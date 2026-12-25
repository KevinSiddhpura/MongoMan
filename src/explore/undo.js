// The last changes made to single documents, so a slip can be put right. Only kept in memory, never written
// anywhere, and forgotten when the server is disconnected or MongoMan closes.
import { decode } from '../shared/bson.js';
import { Problem } from '../shared/connection.js';
import { plainly, putBack } from './explore.js';

const MOST = 50;
const LARGEST = 64 * 1024 * 1024; // All of them together.

export class Undo {
  #list = []; // { link, db, name, before, after, size }, the newest last. `after` is null for a document that was deleted.

  #at(link, { db, name }) { return this.#list.filter((e) => e.link === link.id && e.db === db && e.name === name); }

  /** Remembers how a document was. One that can't be written back byte for byte isn't kept. */
  keep(link, { db, name }, { before, after = null }) {
    if (!decode(before).exact) return;
    this.#list.push({ link: link.id, db, name, before, after, size: before.length + (after?.length ?? 0) });
    let total = this.#list.reduce((n, e) => n + e.size, 0);
    while (this.#list.length > MOST || (total > LARGEST && this.#list.length)) total -= this.#list.shift().size;
  }

  /** What the button on the page offers next: how many there are, and what the newest was. */
  view(link, where) {
    const here = this.#at(link, where);
    const last = here.at(-1);
    return { count: here.length, last: last ? (last.after ? 'edit' : 'delete') : null };
  }

  /** Takes back the newest change in a collection. If that can't be done, it stays in the list. */
  back(link, where) {
    const last = this.#at(link, where).at(-1);
    if (!last) throw new Problem('There\'s nothing to undo here', '', 'Only single edits and deletions can be undone, until you disconnect.');
    return plainly(async () => {
      await putBack(link, where, last);
      this.#list = this.#list.filter((e) => e !== last);
      return { was: last.after ? 'edit' : 'delete' };
    });
  }

  /** After a disconnect, or when a collection or a whole database is gone. */
  forget(link, { db, name } = {}) { this.#list = this.#list.filter((e) => e.link !== link.id || (db && e.db !== db) || (name && e.name !== name)); }
}
