// The real app, started in throwaway folders, updating itself from a pretend release.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { unpack } from '../../src/update/archive.js';
import { install, PARTS, places } from '../../src/update/install.js';
import { tempDir, waitFor } from '../helpers/harness.js';
import { packApp, release, running } from '../helpers/release.js';

const ROOT = path.join(import.meta.dirname, '../..');
const KEY = 'a key for testing';
/** The real app in a folder of its own, and changed copies of it as new versions. */
function copyApp() {
  const root = tempDir();
  for (const name of PARTS) fs.cpSync(path.join(ROOT, name), path.join(root, name), { recursive: true });
  return root;
}
async function startApp(root, base, env = {}) {
  const port = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  const { MONGOMAN_DATA, ...rest } = process.env; // Its data belongs in its own folder.
  const child = spawn(process.execPath, [path.join(root, 'src/start.js')], { cwd: root, env: { ...rest, ...env, MONGOMAN_KEY: KEY, PORT: port, NO_OPEN: '1', MONGOMAN_TEST_RELEASES: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  const ended = new Promise((r) => child.on('exit', r));
  running.add(() => child.kill());
  const call = (name, body) => fetch(`http://127.0.0.1:${port}/api/${name}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': KEY } }).then((r) => r.json()).catch(() => null);
  const up = (f = () => true) => waitFor(async () => { if (child.exitCode !== null) throw new Error('It closed'); const v = await call('update'); return v && f(v); }, 'the app', 20000).catch((err) => { throw new Error(`${err.message}\n${out}`); });
  await up();
  return { call, up, ended, out: () => out };
}

test('the real app updates itself, keeps its data, and closes properly', { timeout: 90000 }, async () => {
  const root = copyApp();
  const { base } = await release('9.0.0', packApp('9.0.0'));
  const app = await startApp(root, base);
  assert.match(app.out(), /#\/ticket\/\w+/, 'there is a link for a browser that didn\'t open');
  const { id, version } = await app.call('update');
  await app.call('update/turn', { on: false });
  assert.equal((await app.call('update/check', {})).latest.version, '9.0.0');
  await app.call('update/start', {});
  await app.up((v) => v.id !== id);
  const now = await app.call('update');
  assert.deepEqual([now.version, now.on, now.latest], ['9.0.0', false, null]);
  await app.up((v) => v.result?.ok === true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(places(root).old, 'package.json'), 'utf8')).version, version, 'the old version is kept');
  assert.equal(fs.existsSync(places(root).swap), false);
  assert.equal((await app.call('update/seen', {})).result, null);
  await app.call('quit', {});
  assert.equal(await app.ended, 0);
});

test('a new version that crashes, or never gets going, is replaced by the old one', { timeout: 90000 }, async () => {
  await Promise.all([['throw new Error("broken")', /closed while starting/, {}], ['setInterval(() => {}, 1000)', /too long/, { MONGOMAN_TEST_LIMIT: '3000' }]].map(async ([code, reason, env]) => {
    const root = copyApp();
    const { base } = await release('9.0.0', packApp('9.0.0', { 'src/server.js': code }));
    const app = await startApp(root, base, env);
    const { id, version } = await app.call('update');
    await app.call('update/check', {});
    await app.call('update/start', {});
    await app.up((v) => v.id !== id);
    const now = await app.call('update');
    assert.equal(now.version, version);
    assert.equal(now.result.ok, false);
    assert.match(now.result.reason, reason);
    assert.match(fs.readFileSync(path.join(root, 'src/server.js'), 'utf8'), /createApp/);
    await app.call('quit', {});
    assert.equal(await app.ended, 0);
  }));
});

test('an update that was cut off is undone the next time the app starts', { timeout: 60000 }, async () => {
  const root = copyApp();
  fs.mkdirSync(places(root).next, { recursive: true });
  for (const { name, body } of await unpack(packApp('9.0.0'))) { const f = path.join(places(root).next, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
  await install(root); // It was put in place, but never got to show that it works.
  const { base } = await release('1.0.0', Buffer.from('nothing new'));
  const app = await startApp(root, base);
  const now = await app.call('update');
  assert.notEqual(now.version, '9.0.0');
  assert.equal(now.result.ok, false);
  await app.call('quit', {});
  assert.equal(await app.ended, 0);
});
