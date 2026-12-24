// Searches from Explore: the ones saved under a name, and the latest ones that were run.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Problem } from '../shared/connection.js';
import { readList, writeList } from '../shared/list-file.js';

const RECENT = 15; // For each collection.
const RECENT_ALL = 500;
const LONGEST = 100_000;
const text = (v) => (typeof v === 'string' ? v : '');

/** Keeps only what belongs to a search. */
function clean(kind, query) {
  let q;
  if (kind === 'steps') q = { steps: (Array.isArray(query?.steps) ? query.steps : []).map((s) => ({ op: text(s?.op), body: text(s?.body) })) };
  else if (kind !== 'find') throw new Problem('Unknown kind of search');
  else if (query?.mode === 'code') q = { mode: 'code', filter: text(query.filter).trim(), sortText: text(query.sortText).trim(), fields: text(query.fields).trim() };
  else q = { mode: 'form', rules: (Array.isArray(query?.rules) ? query.rules : []).filter((r) => text(r?.field).trim()).map((r) => ({ field: r.field.trim(), op: text(r.op), value: text(r.value) })), any: query?.any === 'any' ? 'any' : 'all', sort: text(query?.sort).trim(), down: query?.down === 'down' ? 'down' : 'up' };
  if (JSON.stringify(q).length > LONGEST) throw new Problem('That search is too long to keep');
  return q;
}
const empty = (q) => !(q.steps?.length || q.rules?.length || q.sort || q.filter || q.sortText || q.fields);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class Searches {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'searches.json');
    this.list = readList(this.file);
  }
  #write(list) { writeList(this.file, list); this.list = list; }
  #at({ owner, db, name }) { return this.list.filter((s) => s.owner === owner && s.db === db && s.name === name); }

  /** `where` is { owner, db, name }: the connection and the collection. */
  view(where) {
    const show = ({ id, title, kind, query, at }) => ({ id, title, kind, query, at });
    const here = this.#at(where);
    return {
      saved: here.filter((s) => s.title).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })).map(show),
      recent: here.filter((s) => !s.title).sort((a, b) => b.at - a.at).map(show),
    };
  }

  static title(value) {
    const title = text(value).trim().replace(/\s+/g, ' ');
    if (!title) throw new Problem('Give the search a name first');
    if (title.length > 60) throw new Problem('That name is too long', '', 'Use 60 characters or fewer.');
    return title;
  }
  #named(where, title, kind) { return this.#at(where).find((s) => s.kind === kind && s.title?.toLowerCase() === title.toLowerCase()); }

  save(where, { title, kind, query, replace }) {
    const named = Searches.title(title);
    const q = clean(kind, query);
    if (empty(q)) throw new Problem('There is nothing to save yet', '', 'Fill in the search first.');
    const old = this.#named(where, named, kind);
    if (old && !replace) throw new Problem(`There's already a search called ${old.title}`, '', 'Choose another name, or replace it.');
    this.#write([...this.list.filter((s) => s !== old), { id: old?.id ?? randomUUID(), ...where, title: named, kind, query: q, at: Date.now() }]);
  }
  rename(where, id, title) {
    const named = Searches.title(title);
    const s = this.#at(where).find((x) => x.id === id && x.title);
    if (!s) throw new Problem('That search doesn\'t exist any more');
    const other = this.#named(where, named, s.kind);
    if (other && other !== s) throw new Problem(`There's already a search called ${other.title}`, '', 'Choose another name.');
    this.#write(this.list.map((x) => (x === s ? { ...s, title: named } : x)));
  }

  /** Remembers a search that was just run. The same one again only moves to the top. */
  used(where, { kind, query }) {
    const q = clean(kind, query);
    if (empty(q)) return;
    const again = (s) => !s.title && s.owner === where.owner && s.db === where.db && s.name === where.name && s.kind === kind;
    const earlier = this.list.filter((s) => again(s) && !same(s.query, q)).sort((a, b) => b.at - a.at).slice(0, RECENT - 1);
    const next = [...this.list.filter((s) => !again(s)), ...earlier, { id: randomUUID(), ...where, title: null, kind, query: q, at: Date.now() }];
    const old = new Set(next.filter((s) => !s.title).sort((a, b) => b.at - a.at).slice(RECENT_ALL));
    this.#write(next.filter((s) => !old.has(s)));
  }

  remove(id) { this.#write(this.list.filter((s) => s.id !== id)); }
  clear(where, kind) { const here = new Set(this.#at(where).filter((s) => !s.title && s.kind === kind)); this.#write(this.list.filter((s) => !here.has(s))); }

  /** An address that got a name takes its searches along. */
  adopt(from, to) { if (this.list.some((s) => s.owner === from)) this.#write(this.list.map((s) => (s.owner === from ? { ...s, owner: to } : s))); }
  forget(owner) { if (this.list.some((s) => s.owner === owner)) this.#write(this.list.filter((s) => s.owner !== owner)); }
}
