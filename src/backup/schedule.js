// Backups that start by themselves while the app is open. One that was missed runs the next time it's opened.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backupFolder, BackupJob, isBackup, verifyBackup } from './backup.js';
import { checkPassword } from './lock.js';
import { Problem, scrub } from '../shared/connection.js';
import { inventory } from '../shared/inventory.js';
import { readList, writeList } from '../shared/list-file.js';
import { Servers } from '../servers/servers.js';
import { count } from '../shared/log.js';

const HOUR = 3600_000;
const RETRY = 10 * 60_000;
const TRIES = 3;
const EVERY = ['hours', 'day', 'week'];
/** The name and place a schedule's own password has in the vault. */
const secret = (id) => [`backup:${id}`, 'backup'];

/** The first moment after `from` that a schedule is due, in this computer's own time. */
export function nextRun({ every, at, weekday }, from) {
  if (every === 'hours') return from + 6 * HOUR;
  const [h, m] = at.split(':').map(Number);
  const d = new Date(from);
  for (let i = 0; ; i++) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m);
    if (day.getTime() > from && (every === 'day' || day.getDay() === weekday)) return day.getTime();
  }
}

/** How far a backup is. `found` is null when the server doesn't say how much there is. */
export function tally(items) {
  const data = items.filter((i) => i.type !== 'view');
  const documents = data.reduce((n, i) => n + i.done, 0);
  // A collection can grow while it's being saved.
  const found = data.some((i) => i.total == null) ? null : data.reduce((n, i) => n + Math.max(i.total, i.done), 0);
  return { found, documents, collections: items.length, finished: items.filter((i) => i.phase === 'done').length };
}

export class Schedules {
  #running = null;
  #stopped = false;

  /** `free` tells whether a backup may start now. `servers` has the connections that are open. `now` and `open` can be replaced in tests. */
  constructor(dir, connections, { log = () => {}, notify = () => {}, free = () => true, now = Date.now, tick = 15_000, open, servers = new Servers(connections, { open, keep: false }) } = {}) {
    fs.mkdirSync(dir, { recursive: true });
    Object.assign(this, { file: path.join(dir, 'schedules.json'), connections, servers, log, notify, free, now });
    this.list = readList(this.file);
    this.timer = setInterval(() => this.check(), tick);
    this.timer.unref();
  }

  #write() { writeList(this.file, this.list); }
  #get(id) {
    const s = this.list.find((x) => x.id === id);
    if (!s) throw new Problem('That schedule doesn\'t exist any more');
    return s;
  }

  files() { return this.list.flatMap((s) => s.files.map((f) => f.file)); }

  view() {
    return this.list.map(({ files, tries, ...s }) => {
      const run = this.#running?.id === s.id ? this.#running : null;
      return { ...s, name: this.connections.name(s.connection), place: s.folder, folder: s.folder || backupFolder(), kept: files.length, retrying: tries > 0, running: run && { step: run.step, bytes: 0, ...(run.job ? { ...tally(run.job.state.items), bytes: run.job.state.bytes } : { found: null, documents: 0, collections: null, finished: 0 }) } };
    });
  }

  /** With `locked`, its backups are locked with a password that's kept in the vault, because nobody is there to type it. */
  async save({ password, ...body }) {
    const next = this.#plan(body);
    const id = body.id ?? randomUUID();
    if (body.id) this.#get(id);
    const { vault } = this.connections;
    if (next.locked && password) {
      checkPassword(password);
      try { await vault.save(...secret(id), password); } catch { throw new Problem('The password couldn\'t be remembered', 'Your computer\'s password store didn\'t answer.', 'A schedule needs it to lock backups by itself. Try again, or turn off the lock.'); }
    }
    if (next.locked && !vault.has(secret(id)[0])) throw new Problem('Choose a password for these backups', '', 'Or turn off the lock.');
    if (!next.locked) vault?.remove(secret(id)[0]);
    this.#keep(id, next);
  }

  #plan({ connection, db, folder, every, at, weekday, keep, locked }) {
    const entry = this.connections.list().find((c) => c.id === connection);
    if (!entry) throw new Problem('Choose a saved connection first', '', 'A schedule needs one, so it can connect by itself.');
    if (entry.hasPassword && !entry.remembered) throw new Problem(`The password for ${entry.name} isn't remembered`, 'A schedule has to connect without asking you.', 'Edit the connection and tick "Remember the password".');
    if (!EVERY.includes(every)) throw new Problem('Choose how often it should run');
    if (every !== 'hours' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new Problem('Choose a time', '', 'For example 02:00.');
    if (every === 'week' && !(Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) throw new Problem('Choose a day of the week');
    if (keep !== null && !(Number.isInteger(keep) && keep >= 1 && keep <= 1000)) throw new Problem('Choose how many backups to keep');
    const place = String(folder ?? '').trim();
    if (place && (!path.isAbsolute(place) || !fs.existsSync(place))) throw new Problem('That folder doesn\'t exist', place, 'Create it first, or choose another one.');
    const next = { connection, db: db ? String(db) : null, folder: place, every, at: every === 'hours' ? null : at, weekday: every === 'week' ? weekday : null, keep, locked: Boolean(locked) };
    next.next = nextRun(next, this.now());
    return next;
  }

  #keep(id, next) {
    const s = this.list.find((x) => x.id === id);
    if (s) {
      // Backups of something else don't make way for the new ones. They simply stay.
      if (s.connection !== next.connection || s.db !== next.db) s.files = [];
      Object.assign(s, next, { tries: 0 });
    }
    else this.list.push({ id, on: true, last: null, files: [], tries: 0, ...next });
    this.#write();
  }

  turn(id, on) {
    const s = this.#get(id);
    Object.assign(s, { on: Boolean(on), tries: 0, next: nextRun(s, this.now()) });
    this.#write();
  }

  /** Stops it. The backups it made stay where they are. */
  remove(id) {
    if (this.#running?.id === id) this.#running.job?.cancel();
    this.connections.vault?.remove(secret(id)[0]);
    this.list = this.list.filter((s) => s.id !== id);
    this.#write();
  }
  forget(connection) { for (const s of this.list.filter((x) => x.connection === connection)) this.remove(s.id); }

  /** Starts whatever is due, one at a time. */
  check() {
    if (this.#running || this.#stopped || !this.free()) return null;
    const due = this.list.filter((s) => s.on && s.next <= this.now()).sort((a, b) => a.next - b.next)[0];
    return due ? this.#start(due) : null;
  }
  get running() { return Boolean(this.#running); }
  runNow(id) {
    const s = this.#get(id);
    if (this.#running) throw new Problem('Another scheduled backup is running', '', 'Let it finish first.');
    if (!this.free()) throw new Problem('Something else is running', '', 'Let it finish first.');
    this.#start(s);
  }

  #start(s) {
    const run = { id: s.id, job: null, step: 'connecting' };
    this.#running = run;
    run.done = this.#run(s, run).catch((err) => this.log(`Scheduled backup: ${err.message}`, { bad: true })).finally(() => { this.#running = null; });
    return run.done;
  }

  async #run(s, run) {
    const name = this.connections.name(s.connection) ?? 'a removed connection';
    const what = `${s.db ?? 'all databases'} on ${name}`;
    this.log(`Scheduled backup started: ${what}`);
    let link; let last;
    try {
      link = await this.servers.use(s.connection);
      if (s.locked) {
        run.password = await this.connections.vault.load(...secret(s.id));
        if (!run.password) throw new Problem('The password for locking this backup can\'t be opened', 'It was remembered on another computer, or by another Windows user.', 'Edit the schedule and type the password again. Older backups still open with it.');
      }
      const items = (await inventory(link.client)).filter((c) => !s.db || c.db === s.db);
      if (this.#stopped || !this.list.includes(s)) return;
      if (!items.length) throw new Problem(s.db ? `There's no database called ${s.db} on this server` : 'There is nothing to back up', '', s.db ? 'Check the name, or remove this schedule.' : '');
      run.job = new BackupJob({ link, items, label: `${name}, ${s.db ?? 'all databases'}`, folder: s.folder, password: run.password ?? null });
      run.step = 'saving';
      await run.job.start().done;
      const { status, error, file, bytes, left } = run.job.state;
      if (this.#stopped || !this.list.includes(s)) return; // Still due, so it runs again the next time the app is opened.
      if (status !== 'done') throw new Problem(error?.title ?? 'The backup didn\'t finish', error?.detail, error?.fix);
      s.files.push({ file, size: fs.statSync(file).size });
      const { found, documents } = tally(run.job.state.items);
      last = { at: this.now(), ok: true, file, size: bytes, left, problem: null, found, documents };
      s.tries = 0;
      this.log(`Scheduled backup finished: ${what}, ${count(documents, 'document')}, saved in ${file}`);
    } catch (err) {
      const clean = (t) => scrub(t ?? '', link?.uri);
      last = { at: this.now(), ok: false, problem: { title: clean(err.title ?? 'The backup didn\'t finish'), detail: clean(err.title ? err.detail : err.message), fix: clean(err.fix) } };
      s.tries += 1;
      this.log(`Scheduled backup failed: ${what}. ${last.problem.title}. ${last.problem.detail}`, { bad: true });
    } finally { if (link) await this.servers.release(link); }
    if (this.#stopped || !this.list.includes(s)) return;
    // A laptop that just woke up may not be online yet, so a failure gets a few more tries.
    const again = !last.ok && s.tries < TRIES;
    if (!again) s.tries = 0;
    Object.assign(s, { last, next: again ? Math.min(this.now() + RETRY, nextRun(s, this.now())) : nextRun(s, this.now()) });
    this.#write();
    if (last.ok) await this.#tidy(s, run);
    // Told once, after the last try. A laptop that was only offline for a moment needs no alarm.
    if (!last.ok && !again) this.notify({ title: 'An automatic backup didn\'t work', text: `${what[0].toUpperCase()}${what.slice(1)}: ${last.problem.title}` });
    else if (last.warning) this.notify({ title: 'A new backup couldn\'t be checked', text: `${what[0].toUpperCase()}${what.slice(1)}: older backups were kept.` });
  }

  /** Deletes the oldest ones, only if this schedule made them, and only once the newest is proven to be readable. */
  async #tidy(s, run) {
    // A file that's gone is forgotten, unless its whole folder is away, such as on a USB drive.
    s.files = s.files.filter(({ file }) => fs.existsSync(file) || !fs.existsSync(path.dirname(file)));
    const old = s.keep ? s.files.slice(0, -s.keep) : [];
    if (old.length) try {
      run.step = 'checking';
      await verifyBackup(s.files.at(-1).file, run.password);
      for (const f of old) {
        if (this.#stopped || !fs.existsSync(f.file)) continue;
        // One that was replaced or changed by somebody is no longer ours to delete.
        if (isBackup(f.file) && fs.statSync(f.file).size === f.size) { fs.rmSync(f.file); this.log(`Deleted an old scheduled backup: ${f.file}`); }
        s.files = s.files.filter((x) => x !== f);
      }
    } catch (err) {
      s.last.warning = 'Old backups were kept, because tidying up didn\'t work.';
      this.log(`Old backups were kept. ${err.title ?? err.message}`, { bad: true });
    }
    if (this.list.includes(s)) this.#write();
  }

  async stop() {
    this.#stopped = true;
    clearInterval(this.timer);
    // Without a job it's still connecting, and there's nothing to clean up that's worth waiting for.
    if (this.#running?.job) { this.#running.job.cancel(); await this.#running.done; }
  }
}
