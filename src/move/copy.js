import { setTimeout as sleep } from 'node:timers/promises';
import { decode, get, packId, unpack, unpackId } from '../shared/bson.js';
import { Problem } from '../shared/connection.js';
import { nsOf, targetNs } from '../shared/inventory.js';

const MAX_DOCS = 1000;
const MAX_BYTES = 8 * 1024 * 1024;
const RETRY_CODES = new Set([6, 7, 43, 89, 91, 189, 262, 9001, 10107, 11600, 11602, 13435, 13436]);

export class Stopped extends Error {}

function isTransient(err) {
  if (!err) return false;
  return /^Mongo(Network|ServerSelection|NotConnected|PoolCleared|ConnectionPoolCleared|TopologyClosed)/.test(err.name ?? '')
    || RETRY_CODES.has(err.code)
    || Boolean(err.hasErrorLabel?.('RetryableWriteError'))
    || (err.cause && err.cause !== err && isTransient(err.cause));
}

/** Run fn, waiting and retrying on network trouble or a failover. Long work calls what it's given once it's going again, so old trouble doesn't count. */
export async function withRetry(job, fn, tries = 6) {
  let failed = 0;
  for (;;) {
    job.checkStop();
    try { return await fn(() => { failed = 0; }); } catch (err) {
      failed++;
      if (!isTransient(err) || failed >= tries) throw err;
      job.log(`Connection trouble, trying again (${failed} of ${tries - 1})`);
      await sleep(Math.min(1000 * 2 ** (failed - 1), 15000));
    }
  }
}

const spec = (item) => unpack(item.spec);
const CREATE_OPTIONS = ['capped', 'size', 'max', 'timeseries', 'clusteredIndex', 'expireAfterSeconds', 'collation', 'changeStreamPreAndPostImages', 'viewOn', 'pipeline'];

const withoutVersion = (collation) => Object.fromEntries(Object.entries(collation).filter(([k]) => k !== 'version'));

export function createOptions(options) {
  const out = {};
  for (const key of CREATE_OPTIONS) {
    const value = get(options, key);
    if (value !== undefined) out[key] = key === 'collation' ? withoutVersion(value) : value;
  }
  return out;
}

const exists = async (db, name) => (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;

/** Create the target collection, only ever touching one that this job created or was told to replace. */
export async function prepareTarget(job, item) {
  const db = job.target.client.db(item.toDb);
  let there = await exists(db, item.name);
  if (!item.owned) {
    if (there && !item.replace) {
      throw new Problem(`${targetNs(item)} already exists on the target`, 'It appeared after the checks ran, so it was left alone.', 'Start a new move and choose skip or replace.');
    }
    if (there) { await db.dropCollection(item.name); there = false; }
    item.owned = true;
    job.save();
  } else if (there && item.phase === 'copying' && !item.byId) {
    // No reliable place to continue from, so this one starts again.
    await db.dropCollection(item.name);
    there = false;
  }
  if (!there || !item.byId) { item.copied = 0; item.inexact = 0; item.lastId = null; }
  if (!there) await db.command({ create: item.name, ...createOptions(spec(item).options) });
}

async function insertBatch(coll, docs) {
  try {
    await coll.insertMany(docs, { ordered: false });
  } catch (err) {
    // Already there from before an interruption. Only the _id index exists at this point.
    const errors = [err.writeErrors ?? []].flat();
    if (!errors.length || errors.some((e) => e.code !== 11000)) throw err;
  }
}

async function copyOnce(job, item) {
  await prepareTarget(job, item);
  item.phase = 'copying';
  job.save();
  const from = job.source.client.db(item.db).collection(item.name);
  const to = job.target.client.db(item.toDb).collection(item.name);
  const cursor = from.find({}, { raw: true, batchSize: MAX_DOCS });
  if (item.byId) {
    cursor.sort({ _id: 1 }).hint({ _id: 1 });
    // min() orders across BSON types; a $gt filter would silently skip _ids of other types.
    if (item.lastId) cursor.min({ _id: unpackId(item.lastId) });
  }
  let writing = Promise.resolve();
  let batch = { docs: [], bytes: 0, inexact: 0, last: null };
  const flush = async () => {
    await writing;
    job.checkStop();
    const b = batch;
    batch = { docs: [], bytes: 0, inexact: 0, last: null };
    if (!b.docs.length) return;
    await job.throttle(b.bytes);
    writing = insertBatch(to, b.docs).then(() => {
      item.copied += b.docs.length;
      item.inexact += b.inexact;
      item.retries = 0;
      if (item.byId) item.lastId = b.last;
      job.saveSoon();
    });
    writing.catch(() => {}); // reported by the next await
  };
  try {
    const skip = item.lastId;
    let first = true;
    for await (const raw of cursor) {
      const { doc, exact } = decode(raw);
      if (first) { first = false; if (skip && packId(get(doc, '_id')) === skip) continue; }
      batch.docs.push(doc);
      batch.bytes += raw.length;
      if (!exact) batch.inexact++;
      if (item.byId) batch.last = get(doc, '_id');
      if (batch.docs.length >= MAX_DOCS || batch.bytes >= MAX_BYTES) {
        if (item.byId) batch.last = packId(batch.last);
        await flush();
      }
    }
    if (item.byId && batch.docs.length) batch.last = packId(batch.last);
    await flush();
    await writing;
  } finally {
    await writing.catch(() => {});
    await cursor.close().catch(() => {});
  }
  item.phase = 'copied';
  job.save();
}

export async function copyItem(job, item) {
  item.byId = item.hasIdIndex && item.type === 'collection' && !get(spec(item).options, 'capped');
  item.retries = 0;
  for (;;) {
    job.checkStop();
    try { return await copyOnce(job, item); } catch (err) {
      if (!isTransient(err) || ++item.retries > 6) throw err;
      job.log(`${nsOf(item)}: connection trouble, continuing from the last checkpoint`);
      await sleep(Math.min(1000 * 2 ** (item.retries - 1), 15000));
    }
  }
}

export async function buildIndexes(job, item) {
  const indexes = spec(item).indexes.map((ix) => {
    const entries = (ix instanceof Map ? [...ix] : Object.entries(ix)).filter(([k]) => !['v', 'ns', 'background'].includes(k));
    return Object.fromEntries(entries.map(([k, v]) => [k, k === 'collation' ? withoutVersion(v) : v]));
  });
  if (indexes.length) await job.target.client.db(item.toDb).command({ createIndexes: item.name, indexes });
}

/** Validation rules go on last, so older documents that break them can still be copied. */
export async function applyValidator(job, item) {
  const { options } = spec(item);
  const rules = {};
  for (const key of ['validator', 'validationLevel', 'validationAction']) {
    const value = get(options, key);
    if (value !== undefined) rules[key] = value;
  }
  if (Object.keys(rules).length) await job.target.client.db(item.toDb).command({ collMod: item.name, ...rules });
}
