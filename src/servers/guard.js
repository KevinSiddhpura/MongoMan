// Looks at every saved server now and then while MongoMan is open, but only once somebody turned that on.
// It keeps a week of figures for the Health page, and speaks up when a server is in trouble.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceFile } from '../shared/list-file.js';
import { health } from './health.js';
import { Servers } from './servers.js';
import { ASK_FIRST } from './watch.js';

const EVERY = 5 * 60_000;
const SOON = 60_000; // A second look at trouble, before anybody is told.
const WEEK = 7 * 24 * 3600_000;
const NAMES = { memory: 'Memory', connections: 'Connections', load: 'Load', disk: 'Disk space' };
const read = (file, otherwise) => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : otherwise; } catch { return otherwise; } };
/** Without any network, every server elsewhere seems gone. That says something about this computer, not about them. */
const offline = () => !Object.values(os.networkInterfaces()).flat().some((i) => !i.internal);
const here = (address) => address.split(', ').every((h) => /^(localhost|127\.|\[::1\])/.test(h));

export class Guard {
  #timer = null;
  #busy = null;
  #stopped = false;
  #known = new Map(); // id -> { trouble, times, told, held }, only for as long as MongoMan runs.

  /** `links` are the connections somebody works with, which are used as they are. The others come from `servers`. The rest can be replaced in tests. */
  constructor(dir, { connections, links, notify = () => {}, log = () => {}, now = Date.now, ask = health, open, servers = new Servers(connections, { open, keep: false }), away = offline }) {
    Object.assign(this, { connections, links, servers, notify, log, now, ask, away, setting: path.join(dir, 'watching.json'), file: path.join(dir, 'health.json') });
    this.past = read(this.file, {});
    this.on = read(this.setting, {}).on === true;
    if (this.on) this.#wait(SOON); // Not at once, because a computer that just started may not be online yet.
  }

  #wait(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.check(), ms);
    this.#timer.unref();
  }

  turn(on) {
    this.on = Boolean(on);
    replaceFile(this.setting, JSON.stringify({ on: this.on }));
    this.#known.clear();
    clearTimeout(this.#timer);
    if (this.on) this.#wait(0);
  }

  /** Points are [when, state, memory %, connections %, operations a second, disk %]. Figures nobody may see are null. */
  view(id) { return { on: this.on, every: EVERY, points: Object.hasOwn(this.past, id) ? this.past[id] : [] }; }

  /** The password was typed or changed, so it may be tried again. */
  release(id) { this.#known.delete(id); }
  forget(id) { this.#known.delete(id); if (Object.hasOwn(this.past, id)) { delete this.past[id]; this.#write(); } }

  #write() { replaceFile(this.file, JSON.stringify(this.past)); }

  /** One round. Another one that's still going is used instead of starting a second. */
  check() {
    this.#busy ??= this.#round().catch((err) => this.log(`Watching servers: ${err.message}`, { bad: true })).finally(() => { this.#busy = null; });
    return this.#busy;
  }

  async #round() {
    const away = this.away();
    const list = this.connections.list().filter((c) => !c.needsPassword && !(away && !here(c.address)));
    await Promise.all(list.map((c) => this.#look(c)));
    if (this.#stopped || !this.on) return;
    const oldest = this.now() - WEEK;
    for (const [id, points] of Object.entries(this.past)) { this.past[id] = points.filter(([at]) => at > oldest); if (!this.past[id].length) delete this.past[id]; }
    this.#write();
    this.#wait([...this.#known.values()].some((k) => k.times === 1) ? SOON : EVERY);
  }

  async #look({ id, name }) {
    const live = Object.values(this.links).find((l) => l?.saved === id);
    const known = this.#known.get(id) ?? { trouble: null, times: 0, told: null, held: false };
    if (known.held && !live) return;
    let link; let view; let error;
    try {
      link = live ?? await this.servers.use(id);
      view = await this.ask(link);
    } catch (err) { error = err; } finally { if (link && link !== live) { if (error) await this.servers.lose(link); await this.servers.release(link); } }
    // Removed, turned off or disconnected meanwhile.
    if (this.#stopped || !this.on || !this.connections.name(id) || (error && live && !Object.values(this.links).includes(live))) return;
    const trouble = error ? 'gone' : view.level === 'bad' ? 'bad' : null;
    known.held = Boolean(error) && ASK_FIRST.test(error.title ?? '');
    known.times = known.trouble === trouble ? known.times + 1 : 1;
    known.trouble = trouble;
    this.#known.set(id, known);
    const share = (part) => view?.[part].percent ?? null;
    (this.past[id] ??= []).push([this.now(), error ? 'gone' : view.level, share('memory'), share('connections'), view?.load.rate ?? null, share('disk')]);
    // Twice in a row, so one busy moment or a short break in the network alarms nobody. A wrong password won't fix itself.
    if (known.times >= 2 || known.held) this.#tell(name, known, view, error);
  }

  #tell(name, known, view, error) {
    if (known.told === known.trouble) return;
    known.told = known.trouble;
    const wrong = view && Object.keys(NAMES).filter((k) => view[k].level === 'bad');
    const [title, text] = error ? [`${name} can't be reached`, error.title ?? 'It didn\'t answer.'] : wrong.length ? [`${name} needs attention`, wrong.map((k) => `${NAMES[k]}: ${view[k].text}`).join(' ')] : [`${name} is fine again`, ''];
    this.log(`Watching servers: ${title}${text ? `. ${text}` : ''}`, { bad: Boolean(known.trouble) });
    this.notify({ title, text, bad: Boolean(known.trouble) });
  }

  stop() { this.#stopped = true; clearTimeout(this.#timer); }
}
