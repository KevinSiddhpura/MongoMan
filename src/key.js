// Keeps other programs, and other people who use this computer, from giving the app orders. Whoever starts the server
// makes a key for it, and every request needs that key. The browser gets it with a ticket in the address it's opened
// with, because an address can be seen in the list of running programs. A ticket works once, and not for long.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const LIFE = 5 * 60_000; // How long a ticket works.
const digest = (text) => createHash('sha256').update(String(text)).digest();
const file = (folder) => path.join(folder, 'key');

export const newKey = () => randomBytes(32).toString('hex');
/** The key of the app that's already running with this data folder. */
export const readKey = (folder) => { try { return fs.readFileSync(file(folder), 'utf8'); } catch { return null; } };

/** Without a value it lets every program in. An older MongoMan.exe, or one that just updated itself, doesn't make a key yet. */
export class Key {
  #value;
  #tickets = new Map();
  constructor(value = null) { this.#value = value; }

  fits(given) { return this.#value ? timingSafeEqual(digest(given), digest(this.#value)) : true; }

  ticket() {
    if (!this.#value) return null;
    const id = randomBytes(16).toString('hex');
    this.#tickets.set(id, Date.now() + LIFE);
    return id;
  }

  /** The key, for a ticket that still works. */
  trade(ticket) {
    const until = this.#tickets.get(ticket);
    this.#tickets.delete(ticket);
    return until > Date.now() ? this.#value : null;
  }

  /** So starting MongoMan again can open the page of the one that's running. Only this person can read the file. */
  save(folder) {
    fs.rmSync(file(folder), { force: true });
    if (this.#value) fs.writeFileSync(file(folder), this.#value, { mode: 0o600 });
  }
}
