// Keeps an eye on every saved server at once, for the Health page. It only reads, and gives its connections
// back soon after nobody is looking any more.
import { health } from './health.js';
import { Servers } from './servers.js';

const FRESH = 4500; // A reading this new isn't taken again.
const AGAIN = 30_000; // How long a server that didn't answer is left alone.
const LEAVE = 60_000; // Connections are given back when nobody has asked for this long.
const plain = (e) => ({ title: e.title ?? 'Something went wrong', detail: e.detail ?? e.message ?? '', fix: e.fix ?? '', direct: e.direct ?? null });
/** Trying a wrong password again and again can lock the user out, so that waits for the person. */
export const ASK_FIRST = /password|login|username/i;

export class Watch {
  #seen = new Map(); // id -> { link, busy, at, view, error, hold }
  #timer = null;

  /** `links` are the connections the rest of the app has open. They're used as they are, and never closed here. */
  constructor({ connections, links, servers = new Servers(connections, { keep: false }), log = () => {}, leave = LEAVE, again = AGAIN, fresh = FRESH }) {
    Object.assign(this, { connections, links, servers, log, leave, again, fresh });
  }

  #open(id) { return Object.values(this.links).find((l) => l && (l.saved === id || l.id === id)) ?? null; }
  #entry(id) { if (!this.#seen.has(id)) this.#seen.set(id, {}); return this.#seen.get(id); }

  #list() {
    const saved = this.connections.list();
    const names = new Set(saved.map((c) => c.id));
    const others = Object.values(this.links).filter((l) => l && !names.has(l.saved));
    return [...saved.sort((a, b) => a.name.localeCompare(b.name)), ...others.map((l) => ({ id: l.id, name: l.info.label, address: l.info.label, user: '', needsPassword: false, hasPassword: false, unsaved: true }))];
  }

  /** What's known right now. It never waits for a server, so a slow one doesn't hold up the rest. */
  look() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.close(), this.leave);
    this.#timer.unref();
    const list = this.#list();
    for (const id of this.#seen.keys()) if (!list.some((c) => c.id === id)) this.drop(id);
    return list.map((c) => {
      const live = this.#open(c.id);
      const e = this.#entry(c.id);
      const wait = c.needsPassword && !live && !e.link;
      if (!wait && !e.busy && !(e.hold && !live) && Date.now() - (e.at ?? 0) >= (e.error ? this.again : this.fresh)) this.#read(c.id, e, c.name);
      const state = wait ? 'password' : e.error ? 'failed' : e.view ? 'ok' : 'connecting';
      return { id: c.id, name: c.name, address: c.address, user: c.user, hasPassword: c.hasPassword, unsaved: Boolean(c.unsaved), state, busy: Boolean(e.busy), view: e.view ?? null, error: state === 'failed' ? e.error : null };
    });
  }

  #read(id, e, name) {
    const mine = () => this.#seen.get(id) === e;
    e.busy = (async () => {
      const live = this.#open(id);
      try {
        if (!live && !e.link) {
          const open = this.servers.of(id).some((l) => l.role === 'source');
          const link = await this.servers.use(id);
          if (!mine()) { await this.servers.release(link); return; }
          e.link = link;
          if (!open) this.log(`Health: connected to ${name}, only to read`);
        }
        const view = await health(live ?? e.link);
        Object.assign(e, { view, error: null, hold: false });
      } catch (err) {
        if (live && this.#open(id) !== live) { e.at = 0; return; } // It was disconnected elsewhere just now, which says nothing about the server.
        const error = plain(err);
        if (mine() && e.error?.title !== error.title) this.log(`Health: ${name}: ${error.title}`, { bad: true });
        Object.assign(e, { error, hold: ASK_FIRST.test(error.title) });
        if (e.link) await this.servers.lose(e.link);
        await this.#let(e);
      }
      e.at = Date.now();
    })().finally(() => { e.busy = null; });
  }

  async #let(e) { const { link } = e; e.link = null; if (link) await this.servers.release(link); }

  /** Connects one server now, because someone asked. Returns the address that worked. */
  async retry(id, uri, direct = null) {
    const name = this.connections.name(id);
    const link = await this.servers.open(uri, { role: 'source', direct, saved: id });
    this.servers.keep(link);
    const old = this.#seen.get(id);
    this.#seen.set(id, { link });
    if (old) await this.#let(old);
    this.log(`Health: connected to ${name}, only to read`);
    return link.uri;
  }

  async drop(id) { const e = this.#seen.get(id); this.#seen.delete(id); if (e) await this.#let(e); }
  async close() { clearTimeout(this.#timer); await Promise.all([...this.#seen.keys()].map((id) => this.drop(id))); }
}
