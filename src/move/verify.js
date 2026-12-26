import { createHash } from 'node:crypto';
import { BSON } from 'mongodb';
import { decode, get, packId, unpack, unpackId } from '../shared/bson.js';
import { indexName, lackingIndexes, otherCollections, sorted } from './added.js';
import { createOptions } from './copy.js';
import { listCollections, listIndexes, nsOf, pool, targetNs } from '../shared/inventory.js';

const SAMPLE = 1000;
const rules = (o) => ({ ...createOptions(o), validator: get(o, 'validator'),
  // MongoDB fills these in itself, so a missing value means the default.
  validationLevel: get(o, 'validationLevel') ?? 'strict', validationAction: get(o, 'validationAction') ?? 'error' });

async function compareDocuments(job, item, mode, result, row) {
  const from = job.source.client.db(item.db).collection(item.name);
  const to = job.target.client.db(item.toDb).collection(item.name);
  const note = (kind, id) => { result[kind]++; if (result.examples.length < 10) result.examples.push({ kind, id: BSON.EJSON.stringify({ _id: id }, { relaxed: true }).slice(0, 200) }); };
  let batch = [];
  const compare = async () => {
    const ids = batch.map((raw) => packId(get(decode(raw).doc, '_id')));
    const there = new Map();
    for await (const raw of to.find({ _id: { $in: ids.map(unpackId) } }, { raw: true })) there.set(packId(get(decode(raw).doc, '_id')), Buffer.from(raw));
    batch.forEach((raw, i) => {
      const other = there.get(ids[i]);
      if (!other) note('missing', unpackId(ids[i]));
      else if (Buffer.compare(raw, other) !== 0) note('different', unpackId(ids[i]));
    });
    result.compared += batch.length;
    row.checked += batch.length;
    batch = [];
  };
  const cursor = mode === 'quick' ? from.aggregate([{ $sample: { size: SAMPLE } }], { raw: true }) : from.find({}, { raw: true });
  let bytes = 0;
  for await (const raw of cursor) {
    job.check?.();
    batch.push(Buffer.from(raw));
    bytes += raw.length;
    if (batch.length >= 500 || bytes >= 8e6) { await compare(); bytes = 0; }
  }
  if (batch.length) await compare();
}

/** Time-series documents have no unique _id, so whole collections are compared by an order-free fingerprint. */
async function fingerprint(coll, row, check) {
  let sum = 0n;
  let count = 0;
  for await (const raw of coll.find({}, { raw: true })) {
    check?.();
    const { doc } = decode(raw);
    const text = sorted(doc instanceof Map ? Object.fromEntries(doc) : doc);
    sum = (sum + BigInt(`0x${createHash('sha256').update(text).digest('hex')}`)) % (1n << 256n);
    count++;
    row.checked += 0.5; // Both sides are read, so each document counts for half on each.
  }
  return { sum, count };
}

async function verifyItem(job, item, mode, targetList, row) {
  const { options, indexes } = unpack(item.spec);
  const [here, over] = job.words ?? ['the source', 'the target'];
  const result = { ns: nsOf(item), to: targetNs(item), type: item.type, sourceCount: null, targetCount: null, compared: 0, missing: 0, different: 0, examples: [], problems: [] };
  const there = targetList.find((c) => nsOf(c) === targetNs(item));
  if (!there) { result.problems.push(`Missing on ${over}`); return result; }
  if (sorted(rules(options)) !== sorted(rules(there.options))) result.problems.push('Settings differ (options or validation rules)');
  if (item.type === 'view') return result;

  const from = job.source.client.db(item.db).collection(item.name);
  const to = job.target.client.db(item.toDb).collection(item.name);
  if (item.type === 'timeseries' && mode === 'full') {
    row.phase = 'documents';
    const [a, b] = [await fingerprint(from, row, job.check), await fingerprint(to, row, job.check)];
    Object.assign(result, { sourceCount: a.count, targetCount: b.count, compared: a.count });
    if (a.count === b.count && a.sum !== b.sum) result.problems.push('Same number of documents, but the contents differ');
  } else {
    row.phase = 'counting';
    [result.sourceCount, result.targetCount] = await Promise.all([from.countDocuments({}), to.countDocuments({})]);
    row.total = item.type === 'timeseries' ? 0 : mode === 'quick' ? Math.min(SAMPLE, result.sourceCount) : result.sourceCount;
    row.phase = 'documents';
    if (item.type !== 'timeseries') await compareDocuments(job, item, mode, result, row);
  }
  if (result.sourceCount !== result.targetCount) result.problems.push(`Counts differ: ${result.sourceCount} on ${here}, ${result.targetCount} on ${over}`);
  if (result.missing) result.problems.push(`${result.missing} missing on ${over}`);
  if (result.different) result.problems.push(`${result.different} with different contents`);

  row.phase = 'indexes';
  const [sourceNow, targetNow] = await Promise.all([listIndexes(job.source.client, item.db, item.name), listIndexes(job.target.client, item.toDb, item.name)]);
  const missing = lackingIndexes(sourceNow, targetNow);
  if (missing.length) result.problems.push(`Indexes missing or different: ${missing.join(', ')}`);
  const extra = job.both ? targetNow.map(indexName).filter((x) => !sourceNow.some((ix) => indexName(ix) === x)) : []; // A move doesn't mind indexes that were already there.
  if (extra.length) result.problems.push(`Indexes only on ${over}: ${extra.join(', ')}`);
  result.indexes = sourceNow.length;
  if (result.problems.length && [...indexes, ...sourceNow].some((ix) => get(ix, 'expireAfterSeconds') !== undefined)) {
    result.hint = 'This collection deletes old documents automatically (TTL index), so small count differences can be normal.';
  }
  return result;
}

/** What's shown while verifying: one row for each collection, with the step it's at. */
export const verifyRows = (items, mode) => items.map((it) => ({ db: it.toDb, name: it.name, type: it.type, phase: 'waiting', checked: 0, total: it.type === 'view' ? 0 : mode === 'quick' ? Math.min(SAMPLE, it.total ?? 0) : it.total ?? 0, problems: 0 }));

/** `job` is a move, or a comparison that also has `check`, to stop it, and `words` for its two sides. */
export async function verify(job, mode) {
  const targetList = (await Promise.all([...new Set(job.state.items.map((it) => it.toDb))].map((db) => listCollections(job.target.client, db)))).flat();
  const rows = job.state.verify.items;
  const results = await pool(job.state.items, 3, async (item) => {
    const row = rows[job.state.items.indexOf(item)];
    row.phase = 'settings';
    const result = await verifyItem(job, item, mode, targetList, row);
    Object.assign(row, { phase: 'done', problems: result.problems.length });
    return result;
  });
  const { added, leftOut } = job.both ? { added: [], leftOut: [] } : await otherCollections(job); // A comparison lists those itself.
  return {
    at: Date.now(), mode, ok: !added.length && results.every((r) => !r.problems.length), results,
    notCopied: added, leftOut, skipped: job.state.skipped,
  };
}
