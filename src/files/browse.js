// Lets the page show folders to choose from, so nobody has to type a path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Problem } from '../shared/connection.js';

function places() {
  const home = os.homedir();
  const list = ['Desktop', 'Documents', 'Downloads'].map((name) => ({ name, path: path.join(home, name) })).filter((p) => fs.existsSync(p.path));
  list.unshift({ name: 'Home', path: home });
  if (process.platform !== 'win32') return [...list, { name: 'Computer', path: '/' }];
  const drives = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((d) => `${d}:\\`).filter((d) => fs.existsSync(d));
  return [...list, ...drives.map((d) => ({ name: `Drive ${d.slice(0, 2)}`, path: d }))];
}

// Which files are worth showing: backups, or files that can be imported.
const KINDS = { backup: /\.(archive|gz|dump|bak|locked)$/i, data: /\.((csv|tsv|txt|json|jsonl|ndjson)(\.gz)?|xls[xm]?)$/i };

export function browse(folder, { files = null, near = false } = {}) {
  const at = folder?.trim() ? folder.trim() : os.homedir();
  if (!path.isAbsolute(at)) throw new Problem('Use the full path of the folder', `"${at}" is only part of a path.`);
  let here = path.resolve(at);
  if (near) while (!fs.existsSync(here) && path.dirname(here) !== here) here = path.dirname(here);
  let entries;
  try { entries = fs.readdirSync(here, { withFileTypes: true }); } catch (err) {
    throw new Problem('That folder can\'t be opened', err.code === 'ENOENT' ? `${here} doesn't exist.` : `This computer doesn't let you read ${here}.`, 'Choose another folder.');
  }
  // Windows keeps old shortcut folders such as "Cookies" that nobody can open, so links are tried first.
  const isFolder = (e) => { try { return e.isDirectory() || (e.isSymbolicLink() && Boolean(fs.readdirSync(path.join(here, e.name)))); } catch { return false; } };
  const visible = entries.filter((e) => !/^[.$]/.test(e.name));
  const sorted = (list) => list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const parent = path.dirname(here);
  return {
    path: here, parent: parent === here ? null : parent, places: places(),
    folders: sorted(visible.filter(isFolder).map((e) => ({ name: e.name, path: path.join(here, e.name) }))),
    files: files ? sorted(visible.filter((e) => e.isFile() && KINDS[files].test(e.name)).map((e) => ({ name: e.name, path: path.join(here, e.name) }))) : [],
  };
}
