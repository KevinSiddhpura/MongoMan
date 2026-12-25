// Compares any two databases, on one server or on two. Nothing is changed on either side.
import { Task } from '../backup/backup.js';
import { pack } from '../shared/bson.js';
import { Problem, sameIdentity } from '../shared/connection.js';
import { listCollections, nsOf } from '../shared/inventory.js';
import { verify, verifyRows } from './verify.js';

export class CompareJob extends Task {
  failure = 'The comparison didn\'t finish';

  /** `left` and `right` are { link, db, items, label }, with the collections each side has. */
  constructor({ left, right, mode = 'full' }) {
    super();
    if (left.db === right.db && sameIdentity(left.link.info, right.link.info)) throw new Problem('These are the same database', '', 'Choose another one on either side.');
    for (const side of [left, right]) if (!side.items.length) throw new Problem(`There's nothing in ${side.db || 'that database'}`, '', 'Choose another database.');
    Object.assign(this, { source: left.link, target: right.link, link: left.link, mode: mode === 'quick' ? 'quick' : 'full', });
    const there = new Set(right.items.map((c) => c.name));
    const shared = left.items.filter((c) => there.has(c.name)).map((c) => ({ db: c.db, name: c.name, toDb: right.db, type: c.type, total: c.count, spec: pack({ options: c.options, indexes: c.indexes }) }));
    const names = new Set(left.items.map((c) => c.name));
    this.shared = shared;
    this.state = {
      kind: 'compare', status: 'running', mode: this.mode, startedAt: Date.now(), error: null, left: [], items: [], report: null,
      sides: [left, right].map(({ db, label }) => ({ db, label })), rows: verifyRows(shared, this.mode),
      onlyFirst: left.items.filter((c) => !there.has(c.name)).map((c) => c.name), onlySecond: right.items.filter((c) => !names.has(c.name)).map((c) => c.name),
    };
  }

  async work() {
    const { onlyFirst, onlySecond } = this.state;
    const report = await verify({ source: this.source, target: this.target, words: ['the first', 'the second'], both: true, check: () => this.check(), state: { items: this.shared, skipped: [], verify: { items: this.state.rows } } }, this.mode);
    this.check();
    this.state.report = { mode: report.mode, results: report.results, ok: report.ok && !onlyFirst.length && !onlySecond.length };
  }
}

/** One side of a comparison: what's in a database right now. */
export async function sideOf(link, db, label) {
  const items = await listCollections(link.client, db);
  await Promise.all(items.map(async (c) => { c.indexes = []; c.count = c.type === 'collection' ? await link.client.db(db).collection(c.name).estimatedDocumentCount().catch(() => 0) : 0; }));
  return { link, db, label, items: items.sort((a, b) => (nsOf(a) < nsOf(b) ? -1 : 1)) };
}
