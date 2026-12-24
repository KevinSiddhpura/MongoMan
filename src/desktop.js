// What only the Windows app has: a window that can close while MongoMan keeps running next to the clock.
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from './shared/list-file.js';

export class Desktop {
  constructor(dataDir) { this.file = path.join(dataDir, 'desktop.json'); }
  /** Whether closing the window leaves MongoMan running. It does until somebody turns that off. */
  get tray() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8'))?.tray !== false; } catch { return true; } }
  turn(on) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); replaceFile(this.file, JSON.stringify({ tray: Boolean(on) })); }
}
