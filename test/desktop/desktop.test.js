// The parts of the engine that behave differently inside the Windows app. Nothing here opens a window.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createApp } from '../../src/app.js';
import { Desktop } from '../../src/desktop.js';
import { AppLogin, Login } from '../../src/login.js';
import { Updater } from '../../src/update/update.js';
import { pack } from '../../src/update/archive.js';
import { tempDir } from '../helpers/harness.js';
import { release, text } from '../helpers/release.js';

const ROOT = path.join(import.meta.dirname, '../..');

test('data and backups go where the Windows app says, and otherwise stay in the MongoMan folder', () => {
  const ask = (env) => {
    const { MONGOMAN_HOME, ...rest } = process.env;
    const code = `import { DATA, BACKUPS, ROOT } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src/paths.js')).href)}; console.log(JSON.stringify([DATA, BACKUPS, ROOT]));`;
    return JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...rest, ...env }, encoding: 'utf8' }).stdout);
  };
  const home = tempDir();
  assert.deepEqual(ask({}), [path.join(ROOT, 'data'), path.join(ROOT, 'backups'), ROOT]);
  assert.deepEqual(ask({ MONGOMAN_HOME: home }), [path.join(home, 'data'), path.join(home, 'backups'), ROOT]);
});

test('staying in the tray is on until it\'s turned off, and that is remembered', () => {
  const dir = tempDir();
  assert.equal(new Desktop(dir).tray, true);
  new Desktop(dir).turn(false);
  assert.equal(new Desktop(dir).tray, false);
  new Desktop(dir).turn(true);
  assert.equal(new Desktop(dir).tray, true);
  fs.writeFileSync(path.join(dir, 'desktop.json'), 'nonsense');
  assert.equal(new Desktop(dir).tray, true, 'a damaged file means the usual setting');
});

test('the page and the window can ask for the setting, but only in the Windows app', async () => {
  const dataDir = tempDir();
  for (const desktop of [null, new Desktop(dataDir)]) {
    const { server, shutdown } = createApp({ dataDir, desktop });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const call = async (body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/desktop`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } }); return { status: r.status, body: await r.json() }; };
    try {
      if (!desktop) { assert.equal((await call()).body, null); assert.equal((await call({ tray: false })).status, 400); continue; }
      assert.deepEqual((await call()).body, { tray: true, busy: null });
      assert.deepEqual((await call({ tray: false })).body, { tray: false, busy: null });
      assert.equal(new Desktop(dataDir).tray, false);
    } finally { await shutdown(); server.closeAllConnections(); server.close(); }
  }
});

test('starting at sign-in uses a shortcut with the name and icon of MongoMan.exe', { skip: process.platform !== 'win32' && 'Shortcuts are for Windows' }, async () => {
  const env = { APPDATA: tempDir() };
  const home = path.join(tempDir(), '100% me & $co é');
  fs.mkdirSync(home);
  const exe = path.join(home, 'MongoMan.exe');
  fs.writeFileSync(exe, '');
  const folder = path.join(env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Startup');
  const old = new Login('C:\\old', { platform: 'win32', env, node: 'C:\\node.exe' });
  old.turn(true);
  const app = new AppLogin(exe, { env });
  assert.deepEqual(app.view(), { can: true, on: false, other: true });
  await app.turn(true);
  assert.deepEqual(fs.readdirSync(folder), ['MongoMan.lnk'], 'only one of them starts');
  assert.deepEqual(app.view(), { can: true, on: true, other: false });
  const read = '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:MM_FILE); [Console]::OutputEncoding=[Text.Encoding]::UTF8; $s.TargetPath; $s.Arguments; $s.IconLocation';
  assert.deepEqual(spawnSync('powershell.exe', ['-NoProfile', '-Command', read], { env: { ...process.env, MM_FILE: path.join(folder, 'MongoMan.lnk') }, encoding: 'utf8' }).stdout.trim().split(/\r?\n/), [exe, '--background', `${exe},0`]);
  const other = new AppLogin('C:\\elsewhere\\MongoMan.exe', { env });
  assert.deepEqual(other.view(), { can: true, on: false, other: true });
  await other.turn(false);
  assert.equal(app.view().on, true, 'another copy can\'t turn it off');
  await app.turn(false);
  assert.deepEqual(fs.readdirSync(folder), []);
  // The script that the first Windows app made becomes a shortcut by itself.
  fs.writeFileSync(path.join(folder, 'MongoMan.cmd'), `start "" "${exe.replaceAll('%', '%%')}" --background`);
  await new AppLogin(exe, { env }).ready;
  assert.deepEqual(fs.readdirSync(folder), ['MongoMan.lnk']);
  assert.equal(new AppLogin(exe, { env: {} }).view().can, false);
});

test('an update that needs a newer Windows app is refused, with a way to get it', async () => {
  const packed = (about) => pack([text('package.json', JSON.stringify({ name: 'mongoman', version: '1.1.0', ...about })), ...['src/start.js', 'src/server.js', 'public/index.html', 'node_modules/mongodb/package.json'].map((n) => text(n, '{}'))]);
  const attempt = async (about, desktop) => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'mongoman', version: '1.0.0' }));
    const { feed, files } = await release('1.1.0', packed(about));
    let restarted = false;
    const u = new Updater({ root, dataDir: tempDir(), feed, files, desktop, restart: async () => { restarted = true; } });
    await u.check(); u.start(); await u.done;
    return { restarted, error: u.view().error };
  };
  assert.equal((await attempt({ desktop: 1 }, 1)).restarted, true);
  assert.equal((await attempt({}, 1)).restarted, true, 'one that doesn\'t say works everywhere');
  assert.equal((await attempt({ desktop: 2 }, null)).restarted, true, 'a copy that runs in the browser doesn\'t care');
  for (const about of [{ desktop: 2 }, { engines: { node: '>=99.0.0' } }]) {
    const { restarted, error } = await attempt(about, 1);
    assert.equal(restarted, false);
    assert.match(error.title, /full download/);
    assert.doesNotMatch(error.fix, /nodejs/);
    assert.match(error.fix, /data and backups/);
  }
});
