// Every saved server that was opened stays connected until somebody disconnects it, removes it or closes MongoMan.
// Explore, moves, Health, the watcher and automatic backups all use the same connection.
import { randomUUID } from 'node:crypto';
import { connect, Problem, recheck } from '../shared/connection.js';

const REFUSED = [18, 8000]; // What a server and Atlas say to a wrong login.

export class Servers {
  #kept = new Map(); // `id role` -> link
  #opening = new Map(); // The same, while it's still connecting.
  #apart = new Set(); // Disconnected by hand. Something in the background may still use one, but doesn't keep it.
  #closed = false;

  /** With `keep` off, a connection closes as soon as nobody uses it. `open` can be replaced in tests. */
  constructor(connections, { open = connect, keep = true } = {}) { Object.assign(this, { connections, connect: open, keeps: keep }); }

  #key(link) { return `${link.saved} ${link.role}`; }
  holds(link) { return this.#kept.get(this.#key(link)) === link; }
  async #shut(link) { if (link.users <= 0 && !this.holds(link)) await link.client.close().catch(() => {}); }
  /** The connections to one server: as a source, a target or both, because each has its own safety settings. */
  of(id) { return [...this.#kept.values()].filter((l) => l.saved === id); }

  /** Always makes a new connection. Whoever asked for it uses it, and gives it back with release(). */
  async open(uri, { role, direct = null, saved = null }) {
    const link = Object.assign(await this.connect(uri, { role, direct }), { id: randomUUID(), saved, role, users: 1 });
    // The password was changed on the server. What's open still works, but the next time has to start with a new login.
    link.client.on?.('connectionCheckOutFailed', ({ error }) => { if (REFUSED.includes(error?.code)) this.lose(link); });
    return link;
  }

  /** Keeps a connection that somebody opened by hand. */
  keep(link) {
    this.#apart.delete(link.saved);
    if (!this.keeps || this.#closed || !link.saved || !this.connections.name(link.saved)) return;
    // Another password or address makes the older ones out of date.
    const old = this.of(link.saved).filter((l) => l !== link && (l.role === link.role || l.uri !== link.uri));
    for (const l of old) this.#kept.delete(this.#key(l));
    this.#kept.set(this.#key(link), link);
    for (const l of old) this.#shut(l);
  }

  /** The connection that's already open, if the server still answers on it. */
  async ready(id, role) {
    const link = this.#kept.get(`${id} ${role}`);
    if (!link) return null;
    link.users++;
    try { await recheck(link); if (this.holds(link)) return link; } catch { this.lose(link); }
    await this.release(link);
    return null;
  }

  /** For work in the background: the connection that's open, or a new one. If that fails, the error says why. */
  async use(id, role = 'source') {
    const open = await this.ready(id, role);
    if (open) return open;
    const key = `${id} ${role}`;
    if (!this.#opening.has(key)) this.#opening.set(key, this.#fetch(id, role).finally(() => this.#opening.delete(key)));
    const link = await this.#opening.get(key);
    link.users++;
    return link;
  }

  async #fetch(id, role) {
    const link = await this.open(await this.connections.open(id), { role, saved: id });
    link.users = 0;
    if (this.#closed) { await this.#shut(link); throw new Problem('MongoMan is closing'); }
    if (this.keeps && !this.#apart.has(id) && !this.#kept.has(this.#key(link)) && this.connections.name(id)) this.#kept.set(this.#key(link), link);
    return link;
  }

  /** Somebody is done with it. It only closes if it isn't kept. */
  async release(link) { link.users--; await this.#shut(link); }

  /** It doesn't work any more, so the next one who needs this server connects again. */
  async lose(link) { if (this.holds(link)) this.#kept.delete(this.#key(link)); await this.#shut(link); }

  /** Disconnected by hand. Whatever still uses it finishes first. */
  async part(id) { this.#apart.add(id); await Promise.all(this.of(id).map((l) => this.lose(l))); }
  /** Closes all of them, because the app does. */
  async close() {
    this.#closed = true;
    const all = [...this.#kept.values()];
    this.#kept.clear();
    await Promise.all(all.map((l) => l.client.close().catch(() => {})));
  }
}
