// Everything here happens in throwaway folders, with a pretend release on this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pack, unpack } from '../../src/update/archive.js';
import { install, places, undo } from '../../src/update/install.js';
import { newer, Updater } from '../../src/update/update.js';
import { tempDir, waitFor } from '../helpers/harness.js';
import { release, text } from '../helpers/release.js';

const tiny = (version, more = [], about = {}) => pack([
  text('package.json', JSON.stringify({ name: 'mongoman', version, ...about })), text('src/start.js', 'new'), text('src/server.js', 'new'), text('public/index.html', 'new'), text('node_modules/mongodb/package.json', '{}'), ...more,
]);
function home(version = '1.0.0') {
  const root = tempDir();
  for (const [name, body] of [['package.json', JSON.stringify({ name: 'mongoman', version })], ['src/start.js', 'old'], ['src/gone.js', 'old'], ['public/index.html', 'old'], ['README.md', 'old'], ['data/connections.json', 'mine'], ['backups/shop.archive.gz', 'mine'], ['notes.txt', 'mine']]) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), body);
  }
  return root;
}
const all = (root, at = '') => fs.readdirSync(path.join(root, at), { withFileTypes: true }).filter((f) => f.name !== '.update').flatMap((f) => (f.isDirectory() ? all(root, `${at}${f.name}/`) : [`${at}${f.name}=${fs.readFileSync(path.join(root, at, f.name), 'utf8')}`])).sort();
const lay = async (root, packed) => { for (const { name, body } of await unpack(packed)) { const f = path.join(places(root).next, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); } };

test('versions are compared as numbers', () => {
  assert.ok(newer('1.10.0', '1.9.9')); assert.ok(newer('v2.0.0', '1.0.0')); assert.ok(newer('1.0.1', '1.0.0'));
  for (const [a, b] of [['1.0.0', '1.0.0'], ['0.9.0', '1.0.0'], ['1.1.0-beta', '1.0.0'], ['', '1.0.0'], [undefined, '1.0.0'], ['9.0.0', undefined]]) assert.equal(newer(a, b), false, `${a} ${b}`);
});

test('a packed version comes out the same, and unsafe or damaged ones are refused', async () => {
  const long = `node_modules/${'a'.repeat(80)}/${'b'.repeat(80)}.js`;
  const files = [text('a.txt', 'é ₹'), text(long, 'x'.repeat(1500)), text('empty', ''), { name: 'run.command', mode: 0o755, body: Buffer.from('#!') }];
  const out = await unpack(pack(files));
  assert.deepEqual(out.map((f) => [f.name, f.body.toString(), f.mode]), files.map((f) => [f.name, f.body.toString(), f.mode ?? 0o644]));
  for (const name of ['../out.js', '/etc/x', 'C:/x', 'src\\x', 'src//x', 'src/../../x', './x']) await assert.rejects(unpack(pack([text(name, 'x')])), /doesn't belong/, name);
  const raw = gunzipSync(pack(files));
  await assert.rejects(unpack(gzipSync(raw.subarray(0, 700))), /end is missing/);
  raw[3] ^= 1;
  await assert.rejects(unpack(gzipSync(raw)), /damaged/);
  await assert.rejects(unpack(Buffer.from('hello')));
});

test('installing only replaces the app, and undoing brings everything back', async () => {
  const root = home();
  const before = all(root);
  await lay(root, tiny('1.1.0', [text('LICENSE', 'new')]));
  await install(root);
  const now = all(root);
  for (const mine of ['data/connections.json=mine', 'backups/shop.archive.gz=mine', 'notes.txt=mine', 'README.md=old', 'LICENSE=new', 'src/server.js=new']) assert.ok(now.includes(mine), mine);
  assert.ok(!now.some((f) => f.startsWith('src/gone.js')), 'files the new version doesn\'t have are gone');
  assert.equal(await undo(root), true);
  assert.deepEqual(all(root), before);
  assert.equal(await undo(root), false, 'nothing is left to undo');
});

test('a power cut at any moment of installing or undoing can be put right', async (t) => {
  const rename = fs.renameSync;
  for (const [what, last] of [['install', 8], ['undo', 8]]) for (let at = 0; at < last; at++) {
    const root = home();
    const before = all(root);
    await lay(root, tiny('1.1.0', [text('LICENSE', 'new')]));
    if (what === 'undo') await install(root);
    let n = 0;
    const mock = t.mock.method(fs, 'renameSync', (...a) => { if (n++ >= at) throw new Error('power cut'); return rename(...a); });
    await assert.rejects(what === 'undo' ? undo(root) : install(root), /power cut/, `${what} ${at}`);
    mock.mock.restore();
    await undo(root);
    assert.deepEqual(all(root), before, `${what} stopped at step ${at}`);
  }
});

test('nothing is replaced when another program holds on to the files', async (t) => {
  const root = home();
  const before = all(root);
  await lay(root, tiny('1.1.0'));
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (a, b) => { if (String(a).endsWith('public') && String(b).includes('old')) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return rename(a, b); });
  await assert.rejects(install(root, { tries: 2 }), /locked/);
  assert.deepEqual(all(root), before);
});

test('it looks for a new version, waits until nothing is running, and then restarts', async () => {
  const root = home();
  const { feed, files, asked } = await release('1.1.0', tiny('1.1.0'));
  let work = 'a backup';
  let restarted = 0;
  const u = new Updater({ root, dataDir: tempDir(), feed, files, working: () => work, restart: async () => { restarted++; } });
  assert.throws(() => u.start(), /no new version/);
  await u.check();
  assert.deepEqual([u.view().latest.version, u.view().latest.news], ['1.1.0', ['Something new']]);
  assert.equal(u.view().busy, 'a backup', 'known before the update starts');
  assert.equal(asked[0].headers['user-agent'], 'MongoMan');
  assert.ok(!Object.values(asked[0].headers).some((v) => /kevin|@/i.test(v)), 'nothing personal is sent');
  u.start(); u.start();
  await waitFor(() => u.view().work?.phase === 'waiting', 'the download', 5000);
  assert.deepEqual([u.view().work.waitingFor, u.view().busy], ['a backup', 'a backup']);
  assert.equal(restarted, 0);
  work = null;
  await u.done;
  assert.equal(restarted, 1);
  assert.equal(fs.readFileSync(path.join(places(root).next, 'src/start.js'), 'utf8'), 'new');
  assert.ok(all(root).includes('src/start.js=old'), 'the running app isn\'t touched');
});

test('it can be cancelled while downloading and while waiting', async () => {
  const root = home();
  let go;
  const { feed, files } = await release('1.1.0', tiny('1.1.0'), { hold: new Promise((r) => { go = r; }) });
  const u = new Updater({ root, dataDir: tempDir(), feed, files, working: () => 'a move', restart: async () => assert.fail('restarted') });
  await u.check();
  u.start();
  await waitFor(() => u.view().work.percent > 0, 'the first part', 5000);
  u.cancel(); await u.done;
  assert.deepEqual([u.view().work, u.view().error, u.view().later], [null, null, true]);
  go(); u.start();
  await waitFor(() => u.view().work.phase === 'waiting', 'the download', 5000);
  u.cancel(); await u.done;
  assert.equal(u.view().work, null);
  assert.equal(fs.existsSync(places(root).next), false);
});

test('a wrong download is refused and changes nothing', async () => {
  const cases = [
    [tiny('1.1.0'), { digest: 'a'.repeat(64) }, /damaged/],
    [tiny('1.2.0'), {}, /can't be used/],
    [tiny('1.1.0', [], { name: 'other' }), {}, /can't be used/],
    [tiny('1.1.0', [text('data/connections.json', 'x')]), {}, /can't be used/],
    [tiny('1.1.0', [], { engines: { node: '>=99.0.0' } }), {}, /newer Node/],
    [pack([text('package.json', '{}')]), {}, /can't be used/],
  ];
  for (const [packed, options, title] of cases) {
    const root = home();
    const before = all(root);
    const { feed, files } = await release('1.1.0', packed, options);
    const u = new Updater({ root, dataDir: tempDir(), feed, files, restart: async () => assert.fail('restarted') });
    await u.check(); u.start(); await u.done;
    assert.match(u.view().error.title, title);
    assert.deepEqual(all(root), before);
    assert.equal(fs.existsSync(places(root).next), false);
  }
});

test('a version without a fingerprint, or from somewhere else, isn\'t offered', async () => {
  for (const [options, files] of [[{ digest: '' }, null], [{}, 'https://github.com/somebody/else/']]) {
    const r = await release('1.1.0', tiny('1.1.0'), options);
    const u = new Updater({ root: home(), dataDir: tempDir(), feed: r.feed, files: files ?? r.files, restart: async () => {} });
    await u.check();
    assert.equal(u.view().latest, null);
  }
});

test('looking can be turned off, and a copy that somebody develops in is left alone', async () => {
  const root = home();
  const dataDir = tempDir();
  const { feed, files, asked } = await release('1.1.0', tiny('1.1.0'));
  const make = () => new Updater({ root, dataDir, feed, files, restart: async () => {} });
  make().turn(false);
  const u = make();
  assert.equal(u.view().on, false);
  u.watch(0); await new Promise((r) => setTimeout(r, 300)); u.stop();
  assert.equal(asked.length, 0);
  await u.check(); // Asking for it still works.
  fs.mkdirSync(path.join(root, '.git'));
  assert.equal(u.view().canInstall, false);
  assert.throws(() => u.start(), /can't update itself/);
});

test('a version that was put off stays quiet, also after a restart, until there is a newer one', async () => {
  const [root, dataDir] = [home(), tempDir()];
  const first = await release('1.1.0', tiny('1.1.0'));
  const make = (r) => new Updater({ root, dataDir, feed: r.feed, files: r.files, working: () => 'something small', restart: async () => {} });
  const u = make(first);
  u.later(); // Nothing to put off yet.
  await u.check();
  assert.deepEqual([u.view().later, u.view().busy], [false, null], 'something small isn\'t worth telling');
  u.later();
  assert.equal(u.view().later, true);
  u.turn(false); u.turn(true);
  const again = make(first);
  await again.check();
  assert.deepEqual([again.view().later, again.view().on, again.view().latest.version], [true, true, '1.1.0']);
  const next = make(await release('1.2.0', tiny('1.2.0'), { notes: null }));
  await next.check();
  assert.deepEqual([next.view().later, next.view().latest.news], [false, []]);
});
