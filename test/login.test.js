// Only throwaway folders are used here, so nothing on this computer really starts by itself.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { entry, Login } from '../src/login.js';
import { tempDir, waitFor } from './helpers/harness.js';

const ROOT = path.join(import.meta.dirname, '..');

test('it can be turned on and off, and only ever touches its own file', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const home = tempDir();
    const options = { platform, home, env: { APPDATA: home }, node: '/opt/node' };
    const [a, b] = [new Login('/apps/one', options), new Login('/apps/two', options)];
    assert.deepEqual(a.view(), { can: true, on: false, other: false });
    a.turn(true);
    assert.deepEqual([a.view().on, b.view().on, b.view().other], [true, false, true], platform);
    b.turn(false);
    assert.equal(a.view().on, true, 'another copy can\'t turn it off');
    const { file } = entry('/apps/one', options);
    new Login('/apps/one', { ...options, node: '/new/node' });
    assert.match(fs.readFileSync(file, 'utf8'), /\/new\/node/, 'a Node.js that moved is followed');
    a.turn(false); a.turn(false);
    assert.equal(fs.existsSync(file), false);
  }
  assert.equal(new Login('/apps/one', { platform: 'win32', env: {} }).view().can, false);
});

test('unusual folder names can\'t break the file', () => {
  const at = (platform, root) => entry(root, { platform, env: { APPDATA: '/a', PORT: '5000; rm' }, home: '/h', node: '/n' }).text;
  assert.match(at('win32', '/100% me'), /100%% me/);
  assert.match(at('darwin', '/a&b<c'), /a&amp;b&lt;c/);
  assert.match(at('linux', '/a$b"c%d'), /a\\\\\$b\\\\"c%%d/);
  for (const platform of ['win32', 'darwin', 'linux']) assert.doesNotMatch(at(platform, '/x'), /PORT/, 'an odd port is left out');
});

test('the file really starts the app, without a window or browser', { skip: process.platform !== 'win32' && 'This runs the Windows one', timeout: 40000 }, async () => {
  const home = tempDir();
  const root = path.join(home, 'My 100% apps é & co', 'MongoMan');
  for (const name of ['src', 'public', 'package.json', 'node_modules']) fs.cpSync(path.join(ROOT, name), path.join(root, name), { recursive: true });
  const port = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  const { MONGOMAN_DATA, NO_OPEN, ...rest } = process.env;
  const env = { ...rest, APPDATA: home, PORT: String(port), MONGOMAN_KEY: 'a key for testing', MONGOMAN_TEST_RELEASES: 'http://127.0.0.1:1' };
  const login = new Login(root, { env });
  login.turn(true);
  const { file } = entry(root, { env });
  assert.equal(spawnSync('cmd.exe', ['/d', '/c', `.\\${path.basename(file)}`], { cwd: path.dirname(file), env, timeout: 15000 }).status, 0);
  const call = (name, body) => fetch(`http://127.0.0.1:${port}/api/${name}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': env.MONGOMAN_KEY } }).then((r) => r.json()).catch(() => null);
  await waitFor(() => call('state'), 'the app', 20000);
  assert.equal((await call('login')).on, true);
  assert.equal((await call('login', { on: false })).on, false);
  assert.equal(fs.existsSync(file), false);
  // Starting it again while it runs only opens the page.
  const again = spawn(process.execPath, [path.join(root, 'src/start.js')], { env: { ...env, NO_OPEN: '1' } });
  assert.equal(await new Promise((r) => again.on('exit', r)), 0);
  await call('quit', {});
  await waitFor(async () => !(await call('state')), 'the app to close', 10000);
  const log = fs.readFileSync(path.join(root, 'data', 'background.log'), 'utf8');
  assert.match(log, /has no window/);
  assert.match(log, /MongoMan is closed/);
});
