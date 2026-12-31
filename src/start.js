// Starts the app in the console and the browser. The Windows app starts it from desktop/main.js instead.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { newKey } from './key.js';
import { DATA } from './paths.js';
import { supervise } from './update/supervise.js';

const ROOT = path.join(import.meta.dirname, '..');

// This is how login.js starts it: again, but without a window and without opening the browser. What would be in the
// window goes in a file, which starts over once it gets large.
if (process.argv[2] === '--background') {
  const folder = process.env.MONGOMAN_DATA ?? DATA;
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'background.log');
  const out = fs.openSync(file, fs.existsSync(file) && fs.statSync(file).size > 1e6 ? 'w' : 'a', 0o600);
  spawn(process.execPath, [import.meta.filename], { cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, NO_OPEN: '1', MONGOMAN_BACKGROUND: '1' } }).unref();
  process.exit(0);
}

process.env.MONGOMAN_KEY ??= newKey(); // Stays the same while this runs, so a page that's open still works after an update.
let child = null;
// Closing the window or pressing Ctrl+C reaches the app as well. This only has to wait until it's done.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { if (signal === 'SIGTERM') child?.kill(signal); });

const { code } = await supervise({
  root: ROOT,
  say: (text) => console.log(`\n  ${text}\n`),
  start: (env) => { child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], { cwd: ROOT, windowsHide: true, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, ...env } }); return child; },
});
process.exit(code);
