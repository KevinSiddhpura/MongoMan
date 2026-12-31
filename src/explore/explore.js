// Looking through a server's data, and changing it when the person has allowed that.
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { decode, encode, get, keysOf, packId, unpackId } from '../shared/bson.js';
import { validDbName } from '../move/check.js';
import { Problem } from '../shared/connection.js';
import { isObject, read, readObject, write } from '../shared/text.js';

const LONG = 30_000;
const BIG = 300_000; // Documents above this size are only sent when asked for.
const SAMPLE = 1000;
const number = (v, fallback, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback; };

export function place(db, name) {
  if (typeof db !== 'string' || typeof name !== 'string' || !validDbName(db) || ['admin', 'local', 'config'].includes(db) || !name || name.includes('\0') || name.startsWith('system.')) throw new Problem('That collection can\'t be opened');
}
export function at(link, { db, name }) {
  place(db, name);
  return link.client.db(db).collection(name, { readConcern: { level: 'local' }, writeConcern: { w: 'majority', wtimeoutMS: LONG } });
}

/** Turns what MongoDB says into something people can act on. */
export async function plainly(work) {
  try { return await work(); } catch (e) {
    if (e instanceof Problem) throw e;
    if (e.code === 50) throw new Problem('That took too long, so it was stopped', 'Nothing was changed.', 'Narrow the search, or add an index for the fields you search and sort by.');
    if (e.code === 13) throw new Problem('This user isn\'t allowed to do that', e.message, 'Connect with a user that has more permissions.');
    if (e.code === 11000) throw new Problem('A document with that value already exists', e.message, 'This field has to be different in every document.');
    if (e.code === 121) throw new Problem('The collection\'s rules don\'t allow this document', e.message, 'Check which fields the collection requires.');
    if (e.code === 292) throw new Problem('There\'s too much to sort in memory', e.message, 'Add an index for the field you sort by.');
    throw new Problem('MongoDB didn\'t accept that', e.message);
  }
}

// ---------- searching ----------
const EMPTY = Symbol('nothing');
function guesses(text) {
  const t = String(text ?? '').trim();
  const list = [String(text ?? '')];
  if (/^-?\d+(\.\d+)?$/.test(t)) { try { list.unshift(read(t)); } catch { list.unshift(Number(t)); } }
  if (/^[\da-f]{24}$/i.test(t)) list.unshift(new ObjectId(t));
  if (t === 'true' || t === 'false') list.unshift(t === 'true');
  if (t === 'null') list.unshift(null);
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(t) && !Number.isNaN(Date.parse(t))) list.unshift(new Date(t));
  return list;
}
const day = (text) => { const t = String(text ?? '').trim(); const from = /^\d{4}-\d\d-\d\d$/.test(t) ? new Date(`${t}T00:00:00Z`) : null; return from && !Number.isNaN(from.getTime()) ? [from, new Date(from.getTime() + 86_400_000)] : null; };
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One line of the search form. People don't pick a data type, so "42" finds both the number and the text. */
function rule({ field, op, value }) {
  const f = String(field ?? '').trim();
  if (!f) return EMPTY;
  if (f.startsWith('$')) throw new Problem('A field name can\'t start with $');
  const text = String(value ?? '');
  const range = day(text);
  const is = () => (range ? { $or: [{ [f]: text.trim() }, { [f]: { $gte: range[0], $lt: range[1] } }] } : { [f]: { $in: guesses(text) } });
  const best = (edge) => (range ? range[edge] : guesses(text)[0]);
  switch (op) {
    case 'is': return is();
    case 'not': return { $nor: [is()] };
    case 'has': return { [f]: { $regex: escape(text), $options: 'i' } };
    case 'starts': return { [f]: { $regex: `^${escape(text)}` } };
    case 'more': return range ? { [f]: { $gte: best(1) } } : { [f]: { $gt: best(0) } };
    case 'less': return { [f]: { $lt: best(0) } };
    case 'exists': return { [f]: { $exists: true } };
    case 'missing': return { [f]: { $exists: false } };
    default: throw new Problem('Unknown search');
  }
}
export function toFilter({ rules, filter, any }) {
  if (!Array.isArray(rules)) return readObject(filter, 'The search');
  const list = rules.map(rule).filter((r) => r !== EMPTY);
  return list.length ? { [any ? '$or' : '$and']: list } : {};
}

const version = (raw) => createHash('sha256').update(raw).digest('hex');
function show(raw, { whole = false, change = true } = {}) {
  const { doc, exact } = decode(raw);
  const own = keysOf(doc).includes('_id');
  const out = { id: own ? packId(get(doc, '_id')) : null, size: raw.length, version: version(raw), text: null, editable: false };
  if (raw.length > BIG && !whole) return out;
  out.text = write(doc);
  if (change && own && exact) try { out.editable = Buffer.compare(encode(read(out.text)), raw) === 0; } catch { /* shown, but not safe to edit */ }
  return out;
}
export const bytes = (d) => Buffer.from(d.buffer, d.byteOffset, d.byteLength);

/** By one field, or by whatever was written. Null leaves the order to MongoDB. */
const sortOf = (q) => (q.sortText?.trim() ? readObject(q.sortText, 'The sort order') : q.sort ? { [String(q.sort)]: q.down ? -1 : 1 } : null);

/** Equal values have no order of their own, so each page could put them differently: some documents would show up twice and others never.
 *  An index always gives the same order. Without one MongoDB sorts by itself, and then _id decides between equals. */
async function steady(coll, filter, sort) {
  const keys = keysOf(sort);
  if (!keys.length || keys.includes('_id') || keys.includes('$natural')) return sort;
  const sorts = (v) => Boolean(v) && typeof v === 'object' && (/^SORT/.test(v.stage) || Object.hasOwn(v, '$sort') || Object.entries(v).some(([k, x]) => k !== 'rejectedPlans' && sorts(x)));
  // If MongoDB can't say how it would do it, _id is the safe choice.
  const plan = await coll.find(filter, { sort, maxTimeMS: LONG }).explain('queryPlanner').catch(() => null);
  if (plan && !sorts({ ...plan, command: null })) return sort;
  return new Map([...keys.map((k) => [k, get(sort, k)]), ['_id', 1]]);
}

/** Everything that only looks gets a `signal`. When that's aborted, because nobody waits for the answer any more, the server stops working on it too. */
export async function find(link, q, signal) {
  const coll = at(link, q);
  const filter = toFilter(q);
  const only = readObject(q.fields, 'The list of fields');
  const partial = keysOf(only).length > 0;
  const limit = number(q.limit, 20, 100) || 20;
  const order = sortOf(q);
  return plainly(async () => {
    const start = Date.now();
    const sort = order && await steady(coll, filter, order);
    const cursor = coll.find(filter, { signal, raw: true, maxTimeMS: LONG, skip: number(q.skip, 0, 1e9), limit: limit + 1, batchSize: limit + 1, ...(partial ? { projection: only } : {}), ...(sort ? { sort, allowDiskUse: true } : {}) });
    const list = [];
    try { for await (const d of cursor) list.push(bytes(d)); } finally { await cursor.close(); }
    return { docs: list.slice(0, limit).map((r) => show(r, { change: !partial })), more: list.length > limit, ms: Date.now() - start, filter: write(filter) };
  });
}
export const findOne = (link, q) => plainly(async () => {
  const [raw] = await at(link, q).find({ _id: unpackId(q.id) }, { raw: true, maxTimeMS: LONG, limit: 1 }).toArray();
  if (!raw) throw new Problem('That document is gone', 'Someone deleted it.');
  return show(bytes(raw), { whole: true });
});

export const count = (link, q, signal) => plainly(async () => {
  const filter = toFilter(q);
  try {
    if (!keysOf(filter).length && q.type === 'collection') return { count: await at(link, q).estimatedDocumentCount({ maxTimeMS: 8000 }) };
    return { count: await at(link, q).countDocuments(filter, { signal, maxTimeMS: 8000 }) };
  } catch (e) { if (e.code === 50) return { count: null }; throw e; }
});

/** How MongoDB ran a search: which index it used, and how much it had to read. */
export const explain = (link, q) => plainly(async () => {
  const sort = sortOf(q);
  const plan = await at(link, q).find(toFilter(q), { maxTimeMS: LONG, limit: number(q.limit, 20, 100) || 20, skip: number(q.skip, 0, 1e9), ...(sort ? { sort } : {}) }).explain('executionStats');
  const indexes = new Set();
  let scan = false;
  (function walk(v) {
    if (!v || typeof v !== 'object') return;
    if (v.stage === 'COLLSCAN') scan = true;
    if (v.indexName) indexes.add(v.indexName);
    if (/^(IDHACK|EXPRESS_IXSCAN)$/.test(v.stage)) indexes.add(v.indexName ?? '_id_');
    for (const [k, x] of Object.entries(v)) if (k !== 'rejectedPlans' && k !== 'allPlansExecution') walk(x);
  })(plan);
  const stats = [];
  (function walk(v) { if (!v || typeof v !== 'object') return; if (v.executionStats) stats.push(v.executionStats); else for (const x of Object.values(v)) walk(x); })(plan);
  const sum = (k) => stats.reduce((n, s) => n + Number(s[k] ?? 0), 0);
  return { indexes: [...indexes], scan, read: sum('totalDocsExamined'), found: sum('nReturned'), ms: sum('executionTimeMillis') };
});

// ---------- aggregation ----------
const WRITES = new Set(['$out', '$merge']);
function stagesOf(q) {
  const stages = (Array.isArray(q.stages) ? q.stages : []).map((s, i) => {
    let body;
    try { body = read(s.body); } catch (e) { throw new Problem(`Step ${i + 1} can't be read`, e.detail, e.fix); }
    return { [String(s.op)]: body };
  });
  if (stages.some((s) => Object.keys(s).some((k) => WRITES.has(k)))) throw new Problem('Steps that write aren\'t allowed here', '$out and $merge change data on the server.', 'Use Move or Export to save results somewhere else.');
  return stages;
}
export const aggregate = (link, q, signal) => plainly(async () => {
  const stages = stagesOf(q);
  const limit = number(q.limit, 20, 100) || 20;
  const start = Date.now();
  // The extra $limit only trims what is shown. It can't change the result of the steps before it.
  const cursor = at(link, q).aggregate([...stages, { $limit: limit + 1 }], { signal, raw: true, maxTimeMS: LONG, allowDiskUse: true });
  const list = [];
  try { for await (const d of cursor) list.push(bytes(d)); } finally { await cursor.close(); }
  return { docs: list.slice(0, limit).map((r) => show(r, { change: false })), more: list.length > limit, ms: Date.now() - start };
});

/** Everything a search or an aggregation finds, for saving it to a file. Gives a function that makes the cursor. */
export function everything(q) {
  if (q.kind === 'steps') { const stages = stagesOf(q); return (coll) => coll.aggregate(stages, { raw: true, allowDiskUse: true }); }
  const [filter, projection, sort] = [toFilter(q), readObject(q.fields, 'The list of fields'), sortOf(q)];
  return (coll) => coll.find(filter, { raw: true, ...(keysOf(projection).length ? { projection } : {}), ...(sort ? { sort, allowDiskUse: true } : {}) });
}

// ---------- fields ----------
const NAMES = { Int32: 'Number', Double: 'Number', Long: 'Number', Decimal128: 'Number', ObjectId: 'ID', Binary: 'Binary', Timestamp: 'Timestamp', BSONRegExp: 'Pattern', MinKey: 'Min key', MaxKey: 'Max key', Code: 'Code', DBRef: 'Reference', BSONSymbol: 'Text' };
const kindOf = (v) => (v === null || v === undefined ? 'Empty' : Array.isArray(v) ? 'List' : v instanceof Date ? 'Date' : typeof v === 'string' ? 'Text' : typeof v === 'boolean' ? 'Yes or no' : typeof v === 'number' ? 'Number' : NAMES[v._bsontype] ?? 'Object');
export const fields = (link, q, signal) => plainly(async () => {
  const filter = toFilter(q);
  const found = new Map();
  let total = 0;
  const note = (path, v, depth) => {
    if (found.size >= 500 && !found.has(path)) return;
    const f = found.get(path) ?? { path, seen: 0, doc: -1, kinds: new Map(), values: new Map(), low: null, high: null, lots: false };
    found.set(path, f);
    if (f.doc !== total) { f.seen++; f.doc = total; }
    const kind = kindOf(v);
    f.kinds.set(kind, (f.kinds.get(kind) ?? 0) + 1);
    if (['Number', 'Date'].includes(kind)) { const n = kind === 'Date' ? v.getTime() : Number(v.toString()); if (Number.isFinite(n)) { const key = `${kind}`; if (!f.low || f.low.kind === key) { if (!f.low || n < f.low.n) f.low = { n, kind: key }; if (!f.high || n > f.high.n) f.high = { n, kind: key }; } } }
    if (['Text', 'Number', 'Yes or no', 'ID', 'Date'].includes(kind)) {
      const text = kind === 'Date' ? v.toISOString() : String(v).slice(0, 80);
      if (f.values.has(text) || f.values.size < SAMPLE) f.values.set(text, (f.values.get(text) ?? 0) + 1); else f.lots = true;
    }
    if (kind === 'Object' && depth < 6) for (const k of keysOf(v)) note(`${path}.${k}`, get(v, k), depth + 1);
    if (kind === 'List' && depth < 6) for (const x of v.slice(0, 20)) if (isObject(x)) for (const k of keysOf(x)) note(`${path}.${k}`, get(x, k), depth + 1);
  };
  const cursor = at(link, q).aggregate([{ $match: filter }, { $sample: { size: SAMPLE } }], { signal, raw: true, maxTimeMS: LONG, allowDiskUse: true });
  try { for await (const d of cursor) { const { doc } = decode(bytes(d)); for (const k of keysOf(doc)) note(k, get(doc, k), 0); total++; } } finally { await cursor.close(); }
  const edge = (e) => e && (e.kind === 'Date' ? new Date(e.n).toISOString() : e.n);
  return { sampled: total, fields: [...found.values()].map((f) => {
    const top = [...f.values].sort((a, b) => b[1] - a[1]);
    return { path: f.path, share: f.seen / total, kinds: [...f.kinds].sort((a, b) => b[1] - a[1]).map(([kind, n]) => ({ kind, n })), low: edge(f.low), high: edge(f.high), distinct: f.lots ? null : f.values.size, unique: top.length > 1 && top[0][1] === 1, top: top[0]?.[1] > 1 ? top.slice(0, 5).map(([value, n]) => ({ value, n })) : [] };
  }) };
});

// ---------- indexes ----------
export const indexes = (link, q) => plainly(async () => {
  const coll = at(link, q);
  const list = (await coll.listIndexes({ raw: true }).toArray()).map((d) => (d instanceof Uint8Array ? decode(bytes(d)).doc : d)); // Decoded here to keep the order of the fields.
  const used = new Map();
  for (const s of await coll.aggregate([{ $indexStats: {} }]).toArray().catch(() => [])) used.set(s.name, (used.get(s.name) ?? 0) + Number(s.accesses?.ops ?? 0));
  const sizes = {};
  for (const s of await coll.aggregate([{ $collStats: { storageStats: {} } }]).toArray().catch(() => [])) for (const [n, b] of Object.entries(s.storageStats?.indexSizes ?? {})) sizes[n] = (sizes[n] ?? 0) + Number(b);
  const plainNumber = (v) => (v == null ? null : Number(v.toString()));
  return list.map((ix) => {
    const name = get(ix, 'name');
    const key = get(ix, 'key');
    const weights = get(ix, 'weights');
    const parts = keysOf(key).flatMap((k) => (k === '_ftsx' ? [] : k === '_fts' && weights ? keysOf(weights).map((w) => [w, 'text']) : [[k, get(key, k)]]));
    const partial = get(ix, 'partialFilterExpression');
    return {
      name, fields: parts.map(([field, v]) => ({ field, kind: Number(v?.toString()) > 0 ? 'up' : Number(v?.toString()) < 0 ? 'down' : String(v) })),
      unique: Boolean(get(ix, 'unique')) || name === '_id_', sparse: Boolean(get(ix, 'sparse')), partial: partial ? write(partial) : null, expires: plainNumber(get(ix, 'expireAfterSeconds')), hidden: Boolean(get(ix, 'hidden')),
      used: used.get(name) ?? null, size: sizes[name] ?? null, fixed: name === '_id_' || Boolean(get(ix, 'clustered')),
    };
  });
});

// ---------- changes ----------
export async function needCollection(link, { db, name }) {
  place(db, name);
  const [c] = await link.client.db(db).listCollections({ name }).toArray();
  if (!c) throw new Problem('That collection doesn\'t exist any more');
  if (c.type === 'view') throw new Problem('This is a view, so it can\'t be changed', '', 'Change the collection it comes from.');
  if (c.type === 'timeseries') throw new Problem('Time-series collections can\'t be changed here');
}
function checkFields(doc) {
  if (!isObject(doc)) throw new Problem('A document must be in curly brackets', '', 'For example: { "name": "Asha" }');
  if (keysOf(doc).some((k) => k.startsWith('$'))) throw new Problem('A document\'s field names can\'t start with $');
}
export function refuse(res) { const e = res.writeErrors?.[0]; if (e) throw Object.assign(new Error(e.errmsg), { code: e.code }); if (res.writeConcernError) throw new Problem('The change was made, but not confirmed by enough servers yet', res.writeConcernError.errmsg, 'Refresh in a moment to check it.'); }
export const SAFE = { writeConcern: { w: 'majority', wtimeout: LONG } };

export const insert = (link, q) => plainly(async () => {
  await needCollection(link, q);
  const value = read(q.text);
  const list = Array.isArray(value) ? value : [value];
  if (!list.length || list.length > 1000) throw new Problem('Add between 1 and 1,000 documents at a time');
  list.forEach(checkFields);
  const documents = list.map((d) => (keysOf(d).includes('_id') ? d : new Map([['_id', new ObjectId()], ...keysOf(d).map((k) => [k, get(d, k)])])));
  const res = await link.client.db(q.db).command({ insert: q.name, documents, ordered: true, ...SAFE });
  if (res.writeErrors?.length && res.n) throw new Problem(`Only ${res.n} of ${list.length} documents were added`, res.writeErrors[0].errmsg, 'Fix that document, and add only the ones that are missing.');
  refuse(res);
  return { added: res.n, id: packId(get(documents[0], '_id')) };
});

const CHANGED = () => new Problem('Someone else changed this document', 'Your change wasn\'t saved, so theirs isn\'t lost.', 'Refresh to see the new version, then make your change again.');
/** Finds a document only while it's still exactly this. "Not different" instead of "equal", because MongoDB 4.4 fails on $eq with $$ROOT. */
const exactly = (_id, doc) => ({ _id, $expr: { $not: [{ $ne: ['$$ROOT', { $literal: doc }] }] } });
async function current(link, q) {
  const _id = unpackId(q.id);
  const [raw] = await at(link, q).find({ _id }, { raw: true, limit: 1, maxTimeMS: LONG }).toArray();
  if (!raw) throw new Problem('That document is gone', 'Someone deleted it.', 'Refresh the list.');
  if (version(bytes(raw)) !== q.version) throw CHANGED();
  // Checked again by the server in the same step as the change, so nothing can slip in between.
  return { _id, raw: bytes(raw), same: exactly(_id, decode(bytes(raw)).doc) };
}
/** `keep` gets the document from before and after, so the change can be undone. */
export const replace = (link, q, keep = () => {}) => plainly(async () => {
  await needCollection(link, q);
  const doc = read(q.text);
  checkFields(doc);
  const now = await current(link, q);
  if (!keysOf(doc).includes('_id') || packId(get(doc, '_id')) !== q.id) throw new Problem('The _id can\'t be changed', 'It identifies the document.', 'Put the old _id back. To use a different one, duplicate the document and delete this one.');
  const res = await link.client.db(q.db).command({ update: q.name, updates: [{ q: now.same, u: doc }], ...SAFE });
  refuse(res);
  if (!res.n) throw CHANGED();
  const saved = await findOne(link, q);
  const after = encode(new Map([['_id', now._id], ...keysOf(doc).filter((k) => k !== '_id').map((k) => [k, get(doc, k)])])); // MongoDB always puts _id first.
  if (Buffer.compare(after, now.raw) !== 0) keep({ before: now.raw, after });
  return saved;
});
export const remove = (link, q, keep = () => {}) => plainly(async () => {
  await needCollection(link, q);
  const now = await current(link, q);
  const res = await link.client.db(q.db).command({ delete: q.name, deletes: [{ q: now.same, limit: 1 }], ...SAFE });
  refuse(res);
  if (!res.n) throw CHANGED();
  keep({ before: now.raw });
  return {};
});
/** Undoes one change. A document that somebody else changed or made in the meantime is left alone. */
export async function putBack(link, { db, name }, { before, after }) {
  await needCollection(link, { db, name });
  const { doc } = decode(before);
  const _id = get(doc, '_id');
  const run = (command) => link.client.db(db).command({ ...command, ...SAFE });
  if (!after) {
    if (await at(link, { db, name }).findOne({ _id }, { projection: { _id: 1 }, maxTimeMS: LONG })) throw new Problem('There\'s already a document with that _id again', 'It was left as it is.');
    return refuse(await run({ insert: name, documents: [doc] }));
  }
  const changed = () => new Problem('This document was changed again', 'Undoing would lose that newer change, so nothing was done.', 'Edit the document yourself instead.');
  const [raw] = await at(link, { db, name }).find({ _id }, { raw: true, limit: 1, maxTimeMS: LONG }).toArray();
  if (!raw || Buffer.compare(bytes(raw), after) !== 0) throw changed();
  const res = await run({ update: name, updates: [{ q: exactly(_id, decode(after).doc), u: doc }] });
  refuse(res);
  if (!res.n) throw changed();
}
export const addIndex = (link, q) => plainly(async () => {
  await needCollection(link, q);
  const list = (q.keys ?? []).map((k) => [String(k.field ?? '').trim(), k.kind === 'text' ? 'text' : k.kind === 'down' ? -1 : 1]).filter(([f]) => f);
  if (!list.length) throw new Problem('Choose at least one field');
  const days = q.days === '' || q.days == null ? null : Number(q.days);
  if (days !== null && (!(days >= 0) || days > 24_000 || list.length > 1)) throw new Problem('That number of days can\'t be used', 'Documents can only expire by one date field.');
  return { name: await at(link, q).createIndex(new Map(list), { ...(q.unique ? { unique: true } : {}), ...(days === null ? {} : { expireAfterSeconds: Math.round(days * 86_400) }) }) };
});
export const dropIndex = (link, q) => plainly(async () => {
  await needCollection(link, q);
  if (q.index === '_id_' || q.index === '*' || typeof q.index !== 'string') throw new Problem('That index can\'t be removed');
  await at(link, q).dropIndex(q.index);
  return {};
});
export const createCollection = (link, q) => plainly(async () => {
  const [db, name] = [String(q.db ?? '').trim(), String(q.name ?? '').trim()];
  place(db, name);
  if ((await link.client.db(db).listCollections({ name }, { nameOnly: true }).toArray()).length) throw new Problem('That collection already exists');
  await link.client.db(db).createCollection(name);
  return { db, name };
});
export const dropCollection = (link, q) => plainly(async () => {
  place(q.db, q.name);
  if (q.confirm !== q.name) throw new Problem('Type the collection\'s name to confirm');
  await link.client.db(q.db).collection(q.name).drop();
  return {};
});
export const dropDatabase = (link, q) => plainly(async () => {
  if (!validDbName(q.db)) throw new Problem('That database can\'t be deleted');
  if (q.confirm !== q.db) throw new Problem('Type the database\'s name to confirm');
  await link.client.db(q.db).dropDatabase({ writeConcern: { w: 'majority', wtimeoutMS: LONG } });
  return {};
});
