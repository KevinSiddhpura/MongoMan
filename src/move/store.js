import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../shared/list-file.js';

/** Job checkpoints on disk. Never holds connection strings. */
export class Store {
  constructor(dir) {
    this.dir = path.join(dir, 'jobs');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  file(id, ext = 'json') {
    if (!/^[\w-]+$/.test(id)) throw new Error('Bad job id');
    return path.join(this.dir, `${id}.${ext}`);
  }

  save(state) {
    replaceFile(this.file(state.id), JSON.stringify(state));
  }

  load(id) { return JSON.parse(fs.readFileSync(this.file(id), 'utf8')); }

  list() {
    return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      try { return [this.load(f.slice(0, -5))]; } catch { return []; }
    }).sort((a, b) => b.createdAt - a.createdAt);
  }

  remove(id) {
    for (const ext of ['json', 'changes']) fs.rmSync(this.file(id, ext), { force: true });
  }
}
