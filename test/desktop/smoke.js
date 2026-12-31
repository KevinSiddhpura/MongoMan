// The packed Windows app, started the way somebody would: from a folder with an odd name, without Node.js around.
// Run "npm run desktop:pack" first, then "node --test test/desktop/smoke.js".
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { readClipboard, REAL } from '../helpers/clipboard.js';
import { tempDir, waitFor } from '../helpers/harness.js';
import { packApp, release } from '../helpers/release.js';

const PACKED = path.resolve(process.env.MONGOMAN_PACKED ?? path.join(import.meta.dirname, '../../release/MongoMan'));
const KEY = 'a key for testing';
const windows = process.env.SystemRoot ?? 'C:\\Windows';
const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const made = [];
/** What still runs from a folder. */
const left = (home) => spawnSync(path.join(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command', 'Get-Process MongoMan -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:LOOK_FOR } | ForEach-Object { $_.Id }'], { env: { ...process.env, LOOK_FOR: path.join(home, 'MongoMan.exe') }, encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean).map(Number);
after(() => { for (const home of made) { for (const id of left(home)) try { process.kill(id); } catch { /* gone */ } fs.rmSync(path.dirname(home), { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } });

function unzipped() {
  const home = path.join(tempDir(), 'My 100% apps é મોંગો & co', 'MongoMan');
  fs.cpSync(PACKED, home, { recursive: true });
  made.push(home);
  return home;
}
async function startApp(home, base = 'http://127.0.0.1:1', more = {}) {
  const port = await freePort();
  const env = { SystemRoot: windows, PATH: `${windows}\\System32`, TEMP: process.env.TEMP, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: tempDir(), APPDATA: tempDir(), PORT: String(port), MONGOMAN_TEST_RELEASES: base, MONGOMAN_KEY: KEY, ...more };
  const begun = Date.now();
  const child = spawn(path.join(home, 'MongoMan.exe'), ['--background'], { env, stdio: 'ignore' });
  const ended = new Promise((r) => child.on('exit', r));
  const call = (name, body) => fetch(`http://127.0.0.1:${port}/api/${name}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': KEY } }).then((r) => r.json()).catch(() => null);
  const log = () => { try { return fs.readFileSync(path.join(home, 'data/mongoman.log'), 'utf8'); } catch { return 'no log'; } };
  const up = (f = () => true) => waitFor(async () => { if (child.exitCode !== null) throw new Error('It closed'); const v = await call('update'); return v && f(v); }, 'the app', 30000).catch((err) => { throw new Error(`${err.message}\n${log()}`); });
  await up();
  return { call, up, ended, env, log, took: Date.now() - begun };
}

test('it needs no Node.js, keeps its things next to MongoMan.exe, and closes completely', { timeout: 60000 }, async (t) => {
  const home = unzipped();
  const app = await startApp(home);
  t.diagnostic(`It answered after ${app.took} ms`);
  assert.equal((await fetch(`http://127.0.0.1:${app.env.PORT}/api/state`, { headers: { 'x-mongoman': 'another program' } })).status, 401);
  assert.deepEqual(await app.call('desktop'), { tray: true, busy: null });
  assert.equal((await app.call('state')).folders.backup, path.join(home, 'backups'));
  assert.equal((await app.call('state')).notices.native, true, 'it shows notifications without a page');
  assert.equal((await app.call('update')).canInstall, true);
  assert.equal((await app.call('login', { on: true })).on, true);
  assert.deepEqual(fs.readdirSync(path.join(app.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Startup')), ['MongoMan.lnk']);
  // A second one hands over to the first and leaves.
  const again = spawn(path.join(home, 'MongoMan.exe'), ['--background'], { env: app.env, stdio: 'ignore' });
  assert.equal(await new Promise((r) => again.on('exit', r)), 0);
  assert.ok(await app.call('state'));
  await app.call('quit', {});
  assert.equal(await app.ended, 0);
  assert.match(app.log(), /MongoMan is closed/);
  for (const name of ['mongoman.log', 'window']) assert.ok(fs.existsSync(path.join(home, 'data', name)), name);
  assert.equal(fs.existsSync(path.join(home, 'app/data')), false);
  await waitFor(() => left(home).length === 0, 'every part of it to close', 10000);
});

test('it copies an address to the clipboard, and clears that when it closes', { timeout: 60000, skip: !REAL }, async () => {
  const home = unzipped();
  const address = 'mongodb://shop.example:27017/';
  fs.mkdirSync(path.join(home, 'data'));
  fs.writeFileSync(path.join(home, 'data/connections.json'), JSON.stringify([{ id: 'shop', name: 'Shop', address, asks: false, usedAt: 1 }]));
  const app = await startApp(home);
  assert.deepEqual(await app.call('connections/copy', { id: 'shop' }), { seconds: 60 });
  assert.equal(readClipboard(), address);
  await app.call('quit', {});
  assert.equal(await app.ended, 0);
  assert.equal(readClipboard(), '');
});

test('it updates itself without touching MongoMan.exe', { timeout: 90000 }, async () => {
  const home = unzipped();
  const exe = fs.statSync(path.join(home, 'MongoMan.exe')).mtimeMs;
  const { base } = await release('9.0.0', packApp('9.0.0'));
  const app = await startApp(home, base);
  await app.call('desktop', { tray: false });
  const { id } = await app.call('update');
  assert.equal((await app.call('update/check', {})).latest.version, '9.0.0');
  await app.call('update/start', {});
  await app.up((v) => v.id !== id && v.result?.ok === true);
  assert.equal((await app.call('update')).version, '9.0.0');
  assert.equal((await app.call('desktop')).tray, false, 'settings stay');
  assert.equal(fs.statSync(path.join(home, 'MongoMan.exe')).mtimeMs, exe);
  await app.call('quit', {});
  assert.equal(await app.ended, 0);
});

test('a new version that doesn\'t start is replaced by the one before', { timeout: 90000 }, async () => {
  const home = unzipped();
  const { base } = await release('9.0.0', packApp('9.0.0', { 'src/server.js': 'throw new Error("broken")' }));
  const app = await startApp(home, base);
  const { id, version } = await app.call('update');
  await app.call('update/check', {});
  await app.call('update/start', {});
  await app.up((v) => v.id !== id);
  const now = await app.call('update');
  assert.deepEqual([now.version, now.result.ok], [version, false]);
  await app.call('quit', {});
  assert.equal(await app.ended, 0);
});
