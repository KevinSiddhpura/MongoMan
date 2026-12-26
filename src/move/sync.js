// Live sync. The tailer writes the _ids of changed documents to a file; the applier re-reads those documents
// from the source and makes the target match. Applying the same change twice is harmless.
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { decode, get, keysOf, packId, unpackId } from '../shared/bson.js';
import { Problem } from '../shared/connection.js';
import { nsOf } from '../shared/inventory.js';
import { withRetry } from './copy.js';

const ROTATE_AT = 64 * 1024 * 1024;
const MOST_ASIDE = 1000; // More documents than this with one value aren't a swap that's halfway.
const stamp = (ts) => (BigInt(ts.t) << 32n) | BigInt(ts.i);

/** The cluster time inside a resume token, or null if the token has an unknown format. */
function tokenTime(token) {
  const data = String(token?._data ?? '');
  return /^82[0-9a-f]{16}/i.test(data) ? BigInt(`0x${data.slice(2, 18)}`) : null;
}

/** The newest cluster time the source knows about. `item` is any collection of the move. */
export async function sourceTime(client, item) {
  const r = await client.db('admin').command({ ping: 1 });
  let times = [r.operationTime, r.$clusterTime?.clusterTime].filter(Boolean).map(stamp);
  if (!times.length) {
    // Free Atlas clusters leave the time out of their replies, but tell it when asked. $collStats gives a document for an empty collection too.
    const [d] = await client.db(item.db).collection(item.name).aggregate([{ $collStats: {} }, { $project: { _id: 0, time: '$$CLUSTER_TIME' } }], { readConcern: { level: 'local' } }).toArray();
    times = [d?.time].filter(Boolean).map(stamp);
  }
  if (!times.length) throw new Problem('The source didn\'t report its clock', 'Live sync can\'t confirm that every change arrived.', 'Pause, then use a one-time copy.');
  return times.reduce((a, b) => (a > b ? a : b));
}

/** Cuts off a last line that was only half written when the power went. Returns the size that's left. */
function wholeLines(file) {
  if (!fs.existsSync(file)) return 0;
  const fd = fs.openSync(file, 'r+');
  try {
    const { size } = fs.fstatSync(fd);
    const buffer = Buffer.alloc(64 * 1024);
    let end = size;
    while (end > 0) {
      const from = Math.max(0, end - buffer.length);
      const at = buffer.subarray(0, fs.readSync(fd, buffer, 0, end - from, from)).lastIndexOf(10);
      end = at < 0 ? from : from + at + 1;
      if (at >= 0) break;
    }
    if (end < size) fs.ftruncateSync(fd, end);
    return end;
  } finally { fs.closeSync(fd); }
}

export class Sync {
  constructor(job) {
    this.job = job;
    this.file = job.store.file(job.state.id, 'changes');
    this.items = job.state.items;
    this.index = new Map(this.items.map((it, i) => [nsOf(it), i]).filter(([, i]) => this.items[i].live));
    this.size = wholeLines(this.file);
    if (job.state.appliedOffset > this.size) job.state.appliedOffset = 0;
    this.idle = false;
    this.base = 0; // bytes already applied and cleared from the file
  }

  pipeline() {
    const byDb = new Map();
    for (const ns of this.index.keys()) {
      const { db, name } = this.items[this.index.get(ns)];
      byDb.set(db, [...(byDb.get(db) ?? []), name]);
    }
    const or = [{ operationType: 'invalidate' }];
    // Every database gets its own filter, because free Atlas clusters refuse $in on database names.
    for (const [db, names] of byDb) or.push({ operationType: 'dropDatabase', 'ns.db': db }, { 'ns.db': db, 'ns.coll': { $in: names } }, { 'to.db': db, 'to.coll': { $in: names } });
    return { dbs: [...byDb.keys()], stages: [{ $match: { $or: or } }, { $project: { operationType: 1, ns: 1, to: 1, 'documentKey._id': 1, clusterTime: 1 } }] };
  }

  /** Follow changes until the job stops. onReady fires once the starting point is saved. */
  async tail(onReady) {
    const { job } = this;
    const { dbs, stages } = this.pipeline();
    await withRetry(job, async (recovered) => {
      const token = job.state.token;
      const { client } = job.source;
      const stream = (dbs.length === 1 ? client.db(dbs[0]) : client).watch(stages, {
        promoteValues: false, bsonRegExp: true, maxAwaitTimeMS: 500, batchSize: 1000, readConcern: { level: 'majority' },
        ...(token ? { resumeAfter: token } : {}),
      });
      try {
        let lines = [];
        let started = Date.now();
        while (!job.tailDone) {
          job.checkStop();
          const event = await stream.tryNext();
          recovered();
          if (event) lines.push(this.line(event));
          if (!event || lines.length >= 1000 || Date.now() - started > 500) {
            if (lines.length) {
              const text = lines.join('');
              fs.appendFileSync(this.file, text, { flush: true });
              this.size += Buffer.byteLength(text);
              job.state.changesSeen += lines.length;
              lines = [];
            }
            // Saved only after the changes are in the file, so none can be missed.
            job.state.token = stream.resumeToken;
            this.idle = !event;
            started = Date.now();
            job.saveSoon();
            onReady();
          }
        }
      } catch (err) {
        if (err.code === 286 || /resume point may no longer be in the oplog|resume of change stream was not possible/i.test(err.message)) {
          throw new Problem('The source no longer remembers all the changes made while this was paused',
            'MongoDB keeps a limited history of changes (the oplog), and the pause was longer than that.',
            'Start a new move. A bigger oplog on the source allows longer pauses.', { fatal: true });
        }
        throw err;
      } finally {
        await stream.close().catch(() => {});
      }
    });
  }

  line(event) {
    if (!['insert', 'update', 'replace', 'delete'].includes(event.operationType)) {
      const where = event.ns?.coll ? `${event.ns.db}.${event.ns.coll}` : event.ns?.db ?? 'A database';
      if (['drop', 'rename', 'dropDatabase', 'invalidate'].includes(event.operationType)) {
        throw new Problem(`${where} was dropped or renamed on the source during live sync`,
          'The target was left as it was, in case that was a mistake.', 'Start a new move with the collections as they are now.', { fatal: true });
      }
      return '';
    }
    const i = this.index.get(`${event.ns.db}.${event.ns.coll}`);
    return `${i} ${packId(event.documentKey._id)}\n`;
  }

  /** Apply one chunk of changes. Returns false when there was nothing to do. */
  async step() {
    const { state } = this.job;
    const chunk = this.read();
    if (!chunk && !state.deferred.length) return false;
    const work = new Map();
    const want = (i, id) => work.set(i, (work.get(i) ?? new Set()).add(id));
    for (const [i, id] of state.deferred) want(i, id);
    for (const line of chunk?.lines ?? []) { const [i, id] = line.split(' '); want(Number(i), id); }

    const deferred = [];
    for (const [i, ids] of work) {
      const all = [...ids];
      for (let at = 0; at < all.length; at += 200) {
        const left = await withRetry(this.job, () => this.applyIds(this.items[i], all.slice(at, at + 200)));
        for (const id of left) deferred.push([i, id]);
      }
    }
    state.deferred = deferred;
    if (chunk) { state.appliedOffset = chunk.next; state.changesApplied += chunk.lines.length; }
    if (state.appliedOffset >= this.size && this.size > ROTATE_AT) {
      // Saved first: if the app dies in between, changes are applied twice rather than lost.
      state.appliedOffset = 0;
      this.job.save();
      fs.truncateSync(this.file, 0);
      this.base += this.size;
      this.size = 0;
    }
    this.job.saveSoon();
    return Boolean(chunk) || deferred.length === 0;
  }

  read() {
    const { appliedOffset } = this.job.state;
    if (appliedOffset >= this.size) return null;
    let length = Math.min(256 * 1024, this.size - appliedOffset);
    const fd = fs.openSync(this.file, 'r');
    try {
      for (;;) {
        const buffer = Buffer.alloc(length);
        const n = fs.readSync(fd, buffer, 0, length, appliedOffset);
        const end = buffer.lastIndexOf(10, n - 1);
        if (end >= 0) return { lines: buffer.toString('latin1', 0, end).split('\n').filter(Boolean), next: appliedOffset + end + 1 };
        if (n >= this.size - appliedOffset) return null;
        length *= 4;
      }
    } finally { fs.closeSync(fd); }
  }

  /** Make these documents on the target match the source. Returns the ids blocked by a unique index. */
  async applyIds(item, packed) {
    const from = this.job.source.client.db(item.db).collection(item.name);
    const to = this.job.target.client.db(item.toDb).collection(item.name);
    const found = new Map();
    for await (const raw of from.find({ _id: { $in: packed.map(unpackId) } }, { raw: true })) {
      const { doc, exact } = decode(raw);
      if (!exact) item.inexact++;
      found.set(packId(get(doc, '_id')), doc);
    }
    const gone = packed.filter((id) => !found.has(id));
    if (gone.length) await to.deleteMany({ _id: { $in: gone.map(unpackId) } });

    const conflicts = [];
    const replace = [];
    for (const [id, doc] of found) (keysOf(doc).some((k) => k.startsWith('$')) ? conflicts : replace).push(id);
    if (replace.length) {
      try {
        await to.bulkWrite(replace.map((id) => ({
          replaceOne: { filter: { _id: { $eq: unpackId(id) } }, replacement: found.get(id), upsert: true },
        })), { ordered: false });
      } catch (err) {
        const errors = [err.writeErrors ?? []].flat();
        if (!errors.length || errors.some((e) => ![11000, 66].includes(e.code))) throw err;
        for (const e of errors) conflicts.push(replace[e.index]);
      }
    }
    if (!conflicts.length) return [];
    // A unique value moved between documents. Clear the ones involved, then put them back.
    // Any that still clash wait for the other document's change to arrive.
    await to.deleteMany({ _id: { $in: conflicts.map(unpackId) } });
    const blocked = [];
    for (const id of conflicts) {
      try { await to.insertOne(found.get(id)); } catch (err) {
        if (err.code !== 11000) throw err;
        blocked.push(id);
      }
    }
    return blocked;
  }

  /**
   * Takes the documents that share a unique value off the target, to be copied from the source again with the next changes.
   * Nothing else changes the target meanwhile, so the index can be built after that. Returns false if they can't be told.
   */
  async setAside(item, { keyValue, hexEncoded }) {
    if (!item.live || !keyValue || hexEncoded) return false; // With a collation, MongoDB doesn't give the value itself.
    const to = this.job.target.client.db(item.toDb).collection(item.name);
    const same = Object.fromEntries(Object.entries(keyValue).map(([key, value]) => [key, { $eq: value }]));
    const ids = [];
    for await (const raw of to.find(same, { projection: { _id: 1 }, limit: MOST_ASIDE + 1, raw: true })) ids.push(packId(get(decode(raw).doc, '_id')));
    if (!ids.length || ids.length > MOST_ASIDE) return false;
    // Saved first: if the app dies in between, they're copied once more rather than lost.
    const i = this.items.indexOf(item);
    this.job.state.deferred.push(...ids.map((id) => [i, id]));
    this.job.save();
    await to.deleteMany({ _id: { $in: ids.map(unpackId) } });
    return true;
  }

  /**
   * Apply changes until the target reflects everything written to the source before `until` (default: now).
   * New writes keep arriving meanwhile, so this never waits for the source to go quiet.
   * strict is for the final switch: only the source's clock counts, and nothing may be left waiting.
   */
  async catchUp({ until = null, strict = false, patience = Infinity } = {}) {
    const deadline = Date.now() + patience;
    const goal = until ?? await withRetry(this.job, () => sourceTime(this.job.source.client, this.items.find((it) => it.live)));
    let mark = null;
    for (;;) {
      this.job.checkStop();
      if (mark === null) {
        const time = tokenTime(this.job.state.token);
        if (time === null || !strict ? this.idle || (time !== null && time >= goal) : time >= goal) mark = this.base + this.size;
      }
      const worked = await this.step();
      const applied = this.base + this.job.state.appliedOffset;
      if (mark !== null && applied >= mark && (!strict || !this.job.state.deferred.length)) return true;
      if (Date.now() > deadline) return false;
      if (!worked) await sleep(200);
    }
  }
}
