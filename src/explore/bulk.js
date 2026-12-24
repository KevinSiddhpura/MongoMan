// Changing or deleting every document that matches a search.
import { BackupJob, Task, verifyBackup } from '../backup/backup.js';
import { decode, get, keysOf, packId } from '../shared/bson.js';
import { Problem } from '../shared/connection.js';
import { at, bytes, needCollection, plainly, refuse, SAFE, toFilter } from './explore.js';
import { inventory, nsOf } from '../shared/inventory.js';
import { isObject, read, write } from '../shared/text.js';

const LONG = 30_000;
const MOST = 1_000_000;
const BATCH = 500;
const NUMBERS = ['int', 'long', 'double', 'decimal'];

// ---------- what to change ----------
function path(value, what = 'field') {
  const f = String(value ?? '').trim();
  if (!f) throw new Problem(`Fill in the ${what} first`);
  if (f.includes('\0') || f.split('.').some((p) => !p || p.startsWith('$'))) throw new Problem(`"${f}" can't be used as a field name`, '', 'For a field inside another one, use a dot, such as address.city.');
  if (f === '_id' || f.startsWith('_id.')) throw new Problem('The _id can\'t be changed', 'It identifies the document.');
  return f;
}
function toValue({ kind, value }) {
  const text = String(value ?? '');
  const t = text.trim();
  if (kind === 'text') return text;
  if (kind === 'flag' && ['true', 'false'].includes(t)) return t === 'true';
  if (kind === 'empty') return null;
  if (kind === 'number') return toNumber(t);
  if (kind === 'date') {
    const date = /^\d{4}-\d\d-\d\d$/.test(t) ? new Date(`${t}T00:00:00Z`) : /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(t) ? new Date(t) : null;
    // Without the second check, 31 February would quietly become 3 March.
    if (!date || Number.isNaN(date.getTime()) || (t.length === 10 && date.toISOString().slice(0, 10) !== t)) throw new Problem('That date can\'t be read', t, 'Write it like 2026-01-31, or 2026-01-31T14:30:00Z with a time.');
    return date;
  }
  if (kind === 'code') return read(text);
  throw new Problem('Choose what kind of value it is');
}
function toNumber(t) {
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Problem('That isn\'t a number', t, 'Use only digits, with a dot for decimals.');
  return read(t);
}

/** Turns the form into steps that MongoDB runs the same way for the preview and for the real change. */
function toStages(changes) {
  if (!Array.isArray(changes) || !changes.length) throw new Problem('Choose what to change first');
  const set = {};
  const unset = [];
  const touched = [];
  const never = []; // Documents that match one of these are never changed.
  const checks = [];
  for (const c of changes) {
    const f = path(c.field);
    const parents = (p) => p.split('.').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('.'));
    const names = c.op === 'rename' ? [f, path(c.to, 'new name')] : [f];
    for (const n of names) {
      if (touched.some((t) => t === n || t.startsWith(`${n}.`) || n.startsWith(`${t}.`))) throw new Problem(`${n} is used more than once`, '', 'Change each field only once at a time.');
      touched.push(n);
      for (const p of parents(n)) {
        const plain = { $expr: { $not: [{ $in: [{ $type: `$${p}` }, ['object', 'array', 'missing']] }] } };
        const list = { [p]: { $type: 'array' } };
        if (c.op !== 'unset') { never.push(plain); checks.push({ when: plain, stop: `In some documents, ${p} isn't an object`, detail: `Changing ${n} would erase what's in ${p}.` }); }
        if (['rename', 'add'].includes(c.op)) { never.push(list); checks.push({ when: list, stop: `In some documents, ${p} is a list`, detail: 'Fields inside a list can\'t be renamed or added to here.' }); } else checks.push({ when: list, note: `In some documents, ${p} is a list. The change is made in every entry of it.` });
      }
    }
    if (c.op === 'set') set[f] = { $literal: toValue(c) };
    else if (c.op === 'unset') unset.push(f);
    else if (c.op === 'add') {
      const isNumber = { $in: [{ $type: `$${f}` }, NUMBERS] };
      set[f] = { $cond: [isNumber, { $add: [`$${f}`, { $literal: toNumber(String(c.value ?? '').trim()) }] }, `$${f}`] };
      checks.push({ when: { $expr: { $not: [isNumber] } }, note: `Some documents have no number in ${f}. That field stays as it is there.` });
    } else if (c.op === 'rename') {
      const [, to] = names;
      const both = { [f]: { $exists: true }, [to]: { $exists: true } };
      set[to] = { $cond: [{ $eq: [{ $type: `$${f}` }, 'missing'] }, `$${to}`, `$${f}`] };
      unset.push(f);
      never.push(both);
      checks.push({ when: both, stop: `Some documents already have a field called ${to}`, detail: `Renaming ${f} would erase it.` });
    } else throw new Problem('Unknown change');
  }
  return { stages: [...(keysOf(set).length ? [{ $set: set }] : []), ...(unset.length ? [{ $unset: unset }] : [])], touched, never, checks };
}
const both = (a, b) => (keysOf(a).length ? { $and: [a, b] } : b);

/** The value of a field for the preview. Stops at a list, and shows all of it. */
function look(doc, field) {
  let v = doc;
  for (const p of field.split('.')) {
    if (Array.isArray(v)) break;
    if (!isObject(v) || !keysOf(v).includes(p)) return null;
    v = get(v, p);
  }
  return short(v);
}
const short = (v) => { const t = write(v).replace(/\s*\n\s*/g, ' '); return t.length > 300 ? `${t.slice(0, 300)}…` : t; };

const nameOf = (d) => { const id = get(d, '_id'); return id?._bsontype === 'ObjectId' ? id.toString() : short(id); };
const without = (d) => new Map(keysOf(d).filter((k) => k !== '_id').map((k) => [k, get(d, k)]));

const all = async (cursor) => { const list = []; try { for await (const d of cursor) list.push(decode(bytes(d)).doc); } finally { await cursor.close(); } return list; };

/** Shows what would happen. Changes nothing. */
export const preview = (link, q) => plainly(async () => {
  await needCollection(link, q);
  const filter = toFilter(q);
  const coll = at(link, q);
  const plan = q.action === 'edit' ? toStages(q.changes) : null;
  const matched = await coll.countDocuments(filter, { maxTimeMS: LONG });
  if (matched > MOST) throw new Problem(`That's more than ${MOST.toLocaleString('en')} documents`, 'It\'s too many to change in one go.', plan ? 'Narrow the search, and do it in parts.' : 'Narrow the search, or delete the whole collection.');
  const notes = [];
  for (const c of matched ? plan?.checks ?? [] : []) {
    if (!(await coll.find(both(filter, c.when), { projection: { _id: 1 }, limit: 1, maxTimeMS: LONG }).toArray()).length) continue;
    if (c.stop) throw new Problem(c.stop, c.detail, 'Leave those documents out of your search, or choose another field.');
    notes.push(c.note);
  }
  const raw = { raw: true, maxTimeMS: LONG };
  const before = matched ? await all(coll.find(filter, { ...raw, limit: 3 })) : [];
  if (!plan) return { matched, notes, examples: before.map((d) => ({ id: nameOf(d), text: short(without(d)) })) };
  const after = new Map((before.length ? await all(coll.aggregate([{ $match: { _id: { $in: before.map((d) => get(d, '_id')) } } }, ...plan.stages], raw)) : []).map((d) => [packId(get(d, '_id')), d]));
  return { matched, notes: [...new Set(notes)], examples: before.map((d) => { const next = after.get(packId(get(d, '_id'))); return { id: nameOf(d), fields: plan.touched.map((f) => ({ field: f, before: look(d, f), after: next ? look(next, f) : null })) }; }) };
});

export class BulkJob extends Task {
  failure = 'It stopped before the end';

  constructor({ link, db, name, action, search, changes, expect, backup, folder }) {
    super();
    if (!['edit', 'delete'].includes(action)) throw new Problem('Unknown change');
    if (!Number.isInteger(expect) || expect < 1) throw new Problem('Look at the preview first');
    Object.assign(this, { link, where: { db, name }, action, expect, backup: Boolean(backup), folder, filter: toFilter(search), plan: action === 'edit' ? toStages(changes) : null });
    this.state = { kind: action, status: 'running', step: 'finding', db, name, folder: null, file: null, startedAt: Date.now(), error: null, left: [], changed: 0, atLeast: false, items: [{ ns: `${db}.${name}`, type: 'collection', total: expect, done: 0, bytes: 0, phase: 'waiting', file: null, note: null, error: null }] };
  }
  get copying() { return this.state.step === 'saving' && this.saver ? this.saver.state.items[0] : null; }
  view() { const c = this.copying; return { ...this.state, saved: c && { done: c.done, total: c.total } }; }
  cancel() { super.cancel(); this.saver?.cancel(); }

  work() { return plainly(() => this.change()); }
  async change() {
    const { state, link, where } = this;
    const [item] = state.items;
    await needCollection(link, where);
    // The list is fixed before anything changes, so no document is changed twice, and newer ones aren't touched.
    const ids = [];
    const cursor = at(link, where).find(this.filter, { raw: true, projection: { _id: 1 }, batchSize: 10_000 });
    try { for await (const d of cursor) { this.check(); ids.push(get(decode(bytes(d)).doc, '_id')); if (ids.length > this.expect) break; } } finally { await cursor.close(); }
    if (ids.length !== this.expect) throw new Problem('The matching documents changed since the preview', 'Nothing was changed.', 'Look at the preview again.');
    if (this.backup) await this.save();
    state.step = 'changing';
    item.phase = 'running';
    const db = link.client.db(where.db);
    for (let i = 0; i < ids.length; i += BATCH) {
      this.check();
      const some = ids.slice(i, i + BATCH);
      // The search is asked again, so a document that somebody changed in the meantime is left alone if it no longer matches.
      const q = { $and: [{ _id: { $in: some } }, ...(keysOf(this.filter).length ? [this.filter] : []), ...(this.plan?.never.length ? [{ $nor: this.plan.never }] : [])] };
      const res = await db.command(this.plan ? { update: where.name, updates: [{ q, u: this.plan.stages, multi: true }], ...SAFE } : { delete: where.name, deletes: [{ q, limit: 0 }], ...SAFE });
      state.changed += this.plan ? res.nModified ?? 0 : res.n ?? 0;
      // MongoDB doesn't always count what it did before the document it refused.
      if (res.writeErrors?.length) state.atLeast = true;
      refuse(res);
      item.done += some.length;
    }
    item.phase = 'done';
  }
  async save() {
    const { state, link, where } = this;
    state.step = 'saving';
    const items = (await inventory(link.client)).filter((c) => nsOf(c) === `${where.db}.${where.name}`);
    this.check();
    this.saver = new BackupJob({ link, items, label: `${where.db}.${where.name} before ${this.action === 'edit' ? 'a change' : 'deleting'}`, folder: this.folder });
    await this.saver.start().done;
    this.check();
    const { status, error, file, folder } = this.saver.state;
    if (status !== 'done') throw new Problem('The backup didn\'t finish, so nothing was changed', [error?.title, error?.detail].filter(Boolean).join('. '), error?.fix);
    await verifyBackup(file);
    Object.assign(state, { file, folder });
  }
}
