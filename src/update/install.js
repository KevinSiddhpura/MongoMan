// Puts a new version in place, and takes it out again if it doesn't start. This runs between two versions,
// in supervise.js, so it only uses what comes with Node.js and never loads anything later on.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** What an update may replace. Everything else in the folder stays as it is, above all data and backups. */
export const PARTS = ['src', 'public', 'node_modules', 'docs', 'package.json', 'package-lock.json', 'README.md', 'LICENSE', 'windows.cmd', 'linux.command'];
/** The server closes with this code when a new version is ready to be put in place. */
export const UPDATE = 75;

/** `next` is the unpacked new version, `old` the one before, and `swap` exists until a new version has proven itself. */
export const places = (root) => { const at = (name) => path.join(root, '.update', name); return { next: at('new'), old: at('old'), broken: at('broken'), swap: at('swap.json'), result: at('result.json') }; };

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value), { flush: true }); };
const clear = (place) => fs.rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

/** Antivirus, or a folder that's open somewhere, can hold on to files for a while on Windows. */
async function move(from, to, tries) {
  for (let i = 1; ; i++) {
    try { fs.renameSync(from, to); return; } catch (err) {
      if (i >= tries || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(err.code)) throw err;
      await sleep(250);
    }
  }
}

/** Replaces the old version. Each part is moved, not copied, so this takes a moment only. If it fails, the old one is back. */
export async function install(root, { tries = 40 } = {}) {
  const { next, old, swap } = places(root);
  clear(old);
  fs.mkdirSync(old, { recursive: true });
  const parts = PARTS.filter((name) => fs.existsSync(path.join(next, name)));
  if (!parts.includes('src')) throw new Error('The new version isn\'t there any more');
  // Written first, so that a power cut halfway can be put right.
  write(swap, { parts: parts.map((name) => ({ name, had: fs.existsSync(path.join(root, name)) })) });
  try {
    for (const name of parts) {
      if (fs.existsSync(path.join(root, name))) await move(path.join(root, name), path.join(old, name), tries);
      await move(path.join(next, name), path.join(root, name), tries);
    }
  } catch (err) { await undo(root); throw err; }
}

/** Brings the old version back. It can be repeated, also after stopping halfway. Returns false when there was nothing to undo. */
export async function undo(root, { tries = 40 } = {}) {
  const { next, old, broken, swap } = places(root);
  const { parts } = read(swap) ?? {};
  if (!parts) { clear(swap); return false; }
  for (const { name, had } of parts) {
    const [now, before] = [path.join(root, name), path.join(old, name)];
    const added = !had && !fs.existsSync(path.join(next, name));
    if (!fs.existsSync(before) && !added) continue; // This part wasn't replaced yet, or it's back already.
    clear(broken);
    fs.mkdirSync(broken, { recursive: true });
    if (fs.existsSync(now)) await move(now, path.join(broken, name), tries);
    if (fs.existsSync(before)) await move(before, now, tries);
  }
  for (const place of [swap, broken, next, old]) clear(place);
  return true;
}

/** The new version works, so it stays. The old one is kept until the next update. */
export function settle(root) { const { swap, next } = places(root); clear(swap); clear(next); }

/** How the last update went, for the app to show once. */
export const readResult = (root) => read(places(root).result);
export const writeResult = (root, result) => write(places(root).result, { ...result, at: Date.now() });
export const clearResult = (root) => clear(places(root).result);
