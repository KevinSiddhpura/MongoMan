// Looks for a new version on GitHub, downloads it and checks it. Putting it in place happens in supervise.js, once this has closed.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Problem } from '../shared/connection.js';
import { replaceFile } from '../shared/list-file.js';
import { amount } from '../shared/log.js';
import { unpack } from './archive.js';
import { clearResult, PARTS, places, readResult } from './install.js';
import { fromNotes } from './news.js';

/** Where new versions are published. */
const REPO = 'siddhpurakevin/MongoMan';
const FEED = `https://api.github.com/repos/${REPO}/releases/latest`;
const FILES = `https://github.com/${REPO}/releases/`;
const DAY = 24 * 60 * 60 * 1000;
const LARGEST = 100 * 1024 * 1024;
/** How long each part stays on screen, in milliseconds, so people can follow what happens: a full bar, each check, and the countdown to the restart. */
const PACE = { full: 1200, check: 900, countdown: 5000 };
/** What working() says when only a short request is being answered. */
export const SMALL = 'something small';
const NEEDED = ['package.json', 'src/start.js', 'src/server.js', 'public/index.html', 'node_modules/mongodb/package.json'];

const numbers = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '')?.slice(1).map(Number) ?? null;
/** Whether `a` comes after `b`. Anything that isn't written like 1.2.3 never does. */
export function newer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  if (!x || !y) return false;
  const i = [0, 1, 2].find((n) => x[n] !== y[n]);
  return i !== undefined && x[i] > y[i];
}
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };

/** Removes the new files. Tries again for a few seconds, because antivirus can hold on to one of them. */
const clear = (place) => fs.promises.rm(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
/** What's in a file that was just written, or null. Waits for a file that's locked too. */
async function readBack(file, signal) {
  for (let tries = 1; ; tries++) {
    try { return await fs.promises.readFile(file); } catch (err) { if (tries === 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) return null; }
    await sleep(250, null, { signal });
  }
}

export class Updater {
  id = randomUUID(); // New for every start, so the page can tell that the app was started again.
  #latest = null;
  #work = null; // { phase, percent, checked, restartAt, abort } while a new version is on its way
  #error = null;
  #checking = null;
  #checkedAt = null;

  /** `restart` closes the app for supervise.js, and `desktop` is the number of the Windows app this runs in. `pace` is how long each part is shown. Without `restart`, or in a copy somebody develops in, nothing can be installed. */
  constructor({ root, dataDir, feed = FEED, files = FILES, restart = null, desktop = null, pace = PACE, working = () => null, log = () => {} }) {
    Object.assign(this, { root, feed, files, restart, desktop, pace, working, log, file: path.join(dataDir, 'updates.json') });
    this.version = readJson(path.join(root, 'package.json')).version;
    const { check, later } = readJson(this.file);
    Object.assign(this, { on: check !== false, put: later ?? null });
  }

  get developing() { return ['.git', 'ui/node_modules'].some((name) => fs.existsSync(path.join(this.root, name))); }

  /** Looks now and then, but only while that's turned on. */
  watch(first = 3000) {
    const look = () => { if (this.on && !this.#work) this.check().catch(() => {}); }; // No internet is fine. It's tried again tomorrow.
    this.timers = [setTimeout(look, first), setInterval(look, DAY)];
    for (const t of this.timers) t.unref();
  }
  stop() { for (const t of this.timers ?? []) clearTimeout(t); this.#work?.abort.abort(); }

  view() {
    const result = readResult(this.root);
    const busy = this.working();
    return {
      id: this.id, version: this.version, on: this.on, checkedAt: this.#checkedAt, error: this.#error,
      latest: this.#latest && { version: this.#latest.version, page: this.#latest.page, news: this.#latest.news },
      later: Boolean(this.#latest) && this.#latest.version === this.put, // Somebody chose to do this one later.
      busy: busy === SMALL ? null : busy, // What would have to finish first.
      canInstall: Boolean(this.restart) && !this.developing,
      work: this.#work && { phase: this.#work.phase, percent: this.#work.percent, checked: this.#work.checked, seconds: this.#work.phase === 'ready' ? Math.max(1, Math.ceil((this.#work.restartAt - Date.now()) / 1000)) : null, waitingFor: this.#work.phase === 'waiting' ? busy : null },
      result: result && { ok: result.ok === true, reason: result.reason ?? '' },
    };
  }

  turn(on) { this.on = Boolean(on); this.#write(); }
  /** Keeps quiet about this version from now on. It can still be installed. */
  later() { if (this.#latest) { this.put = this.#latest.version; this.#write(); } }
  #write() { replaceFile(this.file, JSON.stringify({ check: this.on, later: this.put })); }
  seen() { clearResult(this.root); this.#error = null; }

  check() { this.#checking ??= this.#check().finally(() => { this.#checking = null; }); return this.#checking; }
  async #check() {
    let res;
    try {
      res = await fetch(this.feed, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MongoMan' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok && res.status !== 404) throw new Error(`GitHub answered with ${res.status}`);
      const found = res.ok ? await res.json() : null; // 404 means that nothing has been published yet.
      const version = String(found?.tag_name ?? '').replace(/^v/, '');
      const file = found?.assets?.find((a) => a.name === `MongoMan-${version}.tar.gz`);
      const fingerprint = /^sha256:([0-9a-f]{64})$/i.exec(file?.digest ?? '')?.[1].toLowerCase();
      const fine = newer(version, this.version) && fingerprint && String(file.browser_download_url).startsWith(this.files);
      const before = this.#latest?.version;
      this.#latest = fine ? { version, page: `${this.files}tag/${encodeURIComponent(found.tag_name)}`, url: file.browser_download_url, size: file.size, fingerprint, news: fromNotes(found.body) } : null;
      this.#checkedAt = Date.now();
      if (fine && before !== version) this.log(`Version ${version} of MongoMan is ready to install`);
    } catch (err) { throw new Problem('MongoMan couldn\'t look for a new version', err.cause?.message ?? err.message, 'Check your internet connection, then try again.'); }
  }

  /** Answers right away. The page follows along through view(). */
  start() {
    if (this.#work) return;
    if (!this.#latest) throw new Problem('There is no new version');
    if (!this.restart || this.developing) throw new Problem('This copy can\'t update itself', 'It looks like a copy that somebody develops in, or it wasn\'t started with windows.cmd or linux.command.', 'Download the new version from GitHub.');
    this.seen();
    this.later(); // Whoever starts it knows about it, so cancelling doesn't bring the offer back by itself.
    const work = { phase: 'downloading', percent: 0, checked: 0, restartAt: 0, abort: new AbortController() };
    this.#work = work;
    this.done = this.#run(work, this.#latest).catch(async (err) => {
      await clear(places(this.root).next).catch(() => {}); // What's left is removed by the next update.
      if (!work.abort.signal.aborted) {
        this.#error = err instanceof Problem ? { title: err.title, detail: err.detail, fix: err.fix } : { title: 'The new version couldn\'t be downloaded', detail: err.cause?.message ?? err.message, fix: 'Nothing was changed. Try again later.' };
        this.log(`Update: ${this.#error.title}. ${this.#error.detail}`, { bad: true });
      } else this.log('Update cancelled');
      this.#work = null;
    });
  }
  cancel() { if (this.#work && this.#work.phase !== 'restarting') this.#work.abort.abort(); }

  async #run(work, latest) {
    const { signal } = work.abort;
    this.log(`Downloading version ${latest.version}, ${amount(latest.size)}`);
    await this.#fetchAndVerify(work, latest);
    this.log(`Version ${latest.version} is downloaded and verified`);
    // A click is only waited for at the very end. Real work that starts during the countdown makes it wait, and then count again.
    const busy = () => { const w = this.working(); return w === SMALL ? null : w; };
    do {
      if (busy()) {
        work.phase = 'waiting';
        this.log(`Version ${latest.version} is installed once this is finished: ${busy()}`);
        while (busy()) await sleep(500, null, { signal });
      }
      work.restartAt = Date.now() + this.pace.countdown;
      work.phase = 'ready';
      while (!busy() && (this.working() || Date.now() < work.restartAt)) await sleep(100, null, { signal });
    } while (busy());
    signal.throwIfAborted();
    work.phase = 'restarting';
    this.log(`Closing to install version ${latest.version}`);
    await this.restart();
  }

  /** On its own, so the whole download doesn't stay in memory while a long move is waited for. */
  async #fetchAndVerify(work, latest) {
    const { signal } = work.abort;
    const packed = await this.#download(work, latest);
    await sleep(this.pace.full, null, { signal }); // A full bar is worth seeing.
    work.phase = 'verifying';
    const passed = async () => { work.checked++; await sleep(this.pace.check, null, { signal }); };
    await sleep(this.pace.check, null, { signal });
    this.#fingerprint(packed, latest.fingerprint);
    await passed();
    const files = await this.#inspect(packed, latest.version);
    await passed();
    await this.#save(files, signal);
    await passed();
  }

  async #download(work, { url, size }) {
    const res = await fetch(url, { headers: { 'User-Agent': 'MongoMan' }, signal: work.abort.signal });
    if (!res.ok) throw new Error(`GitHub answered with ${res.status}`);
    const parts = [];
    let got = 0;
    for await (const part of res.body) {
      got += part.length;
      if (got > LARGEST) throw new Error('The file is much larger than it should be');
      parts.push(part);
      work.percent = size ? Math.min(100, Math.floor((got / size) * 100)) : null;
    }
    work.percent = 100;
    return Buffer.concat(parts);
  }

  /** The first check: it's exactly the file GitHub has. */
  #fingerprint(packed, fingerprint) {
    if (createHash('sha256').update(packed).digest('hex') !== fingerprint) throw new Problem('The download is damaged, so it wasn\'t used', 'Its fingerprint isn\'t the one GitHub gives for this version.', 'Nothing was changed. Try again later.');
  }

  /** The second check: everything is in there, nothing else is, and it can run here. Returns its files. */
  async #inspect(packed, version) {
    const wrong = (detail) => new Problem('The new version can\'t be used', detail, 'Nothing was changed.');
    let files;
    try { files = await unpack(packed); } catch (err) { throw wrong(`${err.message}.`); }
    const stray = files.find((f) => !PARTS.includes(f.name.split('/')[0]));
    if (stray) throw wrong(`It holds something that doesn't belong there: ${stray.name}.`);
    if (NEEDED.some((name) => !files.some((f) => f.name === name))) throw wrong('Part of it is missing.');
    const about = JSON.parse(files.find((f) => f.name === 'package.json').body.toString('utf8'));
    if (about.name !== 'mongoman' || about.version !== version) throw wrong('It isn\'t the version it says it is.');
    // An update replaces the app folder, not MongoMan.exe with the Node.js inside it.
    const full = () => new Problem(`Version ${version} needs a full download`, 'It comes with a newer MongoMan.exe, which can\'t be replaced while it runs.', 'Nothing was changed. Download the Windows file from GitHub, close MongoMan, and unzip it over this folder. Your data and backups folders stay.');
    if (this.desktop && about.desktop > this.desktop) throw full();
    const node = /(\d+\.\d+\.\d+)/.exec(about.engines?.node ?? '')?.[1];
    if (node && newer(node, process.versions.node)) throw this.desktop ? full() : new Problem(`Version ${version} needs a newer Node.js`, `It needs ${node}, and this computer has ${process.versions.node}.`, 'Install the LTS version from nodejs.org, start MongoMan again, then update.');
    return files;
  }

  /** The third check: puts the files next to the app, and reads every one back to see that it arrived whole. */
  async #save(files, signal) {
    const { next } = places(this.root);
    await clear(next);
    for (const { name, mode, body } of files) {
      const file = path.join(next, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body, { mode: mode & 0o111 ? 0o755 : 0o644 });
    }
    for (const { name, body } of files) {
      signal.throwIfAborted();
      const saved = await readBack(path.join(next, name), signal);
      if (!saved?.equals(body)) throw new Problem('The new version wasn\'t saved correctly', `${name} isn't the same on your disk as in the download.`, 'Nothing was changed. Check that the disk isn\'t full and that antivirus isn\'t blocking it, then try again.');
    }
  }
}
