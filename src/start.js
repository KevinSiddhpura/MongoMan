// Starts the app and stays behind it. When the app asks for an update, this puts the new version in place
// and starts that. If the new version doesn't come up, the old one is put back.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { install, settle, undo, UPDATE, writeResult } from './update/install.js';

const ROOT = path.join(import.meta.dirname, '..');
const LIMIT = Number(process.env.MONGOMAN_TEST_LIMIT) || 60_000; // How long a new version may take to start.
const say = (text) => console.log(`\n  ${text}\n`);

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

let child = null;
// Closing the window or pressing Ctrl+C reaches the app as well. This only has to wait until it's done.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { if (signal === 'SIGTERM') child?.kill(signal); });

/** Runs the app until it closes. A new version has to say in time that it works, or it's stopped. */
function run({ env = {}, trial = false, onReady = () => {} }) {
  return new Promise((done) => {
    let ready = false;
    let slow = false;
    child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], { cwd: ROOT, windowsHide: true, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, ...env } });
    const timer = trial && setTimeout(() => { slow = true; child.kill('SIGKILL'); }, LIMIT);
    child.on('message', (m) => { if (m === 'ready' && !ready && !slow) { ready = true; clearTimeout(timer); onReady(); } });
    child.on('error', (err) => { clearTimeout(timer); done({ ready, slow, code: 1, err }); });
    child.on('exit', (code) => { clearTimeout(timer); done({ ready, slow, code: code ?? 1 }); });
  });
}

// The power may have gone during an update. The new version hadn't proven itself yet, so the old one comes back.
if (await undo(ROOT)) { writeResult(ROOT, { ok: false, reason: 'The computer or the app was closed before the update was done.' }); say('The last update wasn\'t finished, so the version from before is back.'); }

let env = {};
let trial = false;
for (;;) {
  const { ready, slow, code } = await run({ env, trial, onReady: () => { if (trial) { settle(ROOT); writeResult(ROOT, { ok: true }); } } });
  if (trial && !ready) {
    say('The new version didn\'t start. Going back to the version from before.');
    // If even this fails, starting the app again finishes it.
    try { await undo(ROOT); } catch (err) { say(`That didn't work yet: ${err.message}. Close this window, then start MongoMan again.`); process.exit(1); }
    writeResult(ROOT, { ok: false, reason: slow ? 'It took too long to start.' : 'It closed while starting.' });
    trial = false;
    continue;
  }
  if (code !== UPDATE) process.exit(code);
  env = { NO_OPEN: '1' }; // The page that's already open finds the new version by itself.
  say('Installing the new version. This only takes a moment.');
  try { await install(ROOT); trial = true; } catch (err) {
    trial = false;
    writeResult(ROOT, { ok: false, reason: ['EPERM', 'EBUSY', 'EACCES'].includes(err.code) ? 'Another program is using the files in the MongoMan folder. Close it, then try again.' : err.message });
    say('The new version couldn\'t be put in place, so the version from before is still here.');
  }
}
