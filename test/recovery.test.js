// What happens when something goes wrong, or changes, halfway.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BSON, Long } from 'mongodb';
import { createApp } from '../src/app.js';
import { BackupJob, RestoreJob } from '../src/backup/backup.js';
import { ExportJob } from '../src/files/export.js';
import { revealCommand } from '../src/files/show.js';
import { withRetry } from '../src/move/copy.js';
import { Job } from '../src/move/job.js';
import { Sync } from '../src/move/sync.js';
import { inventory } from '../src/shared/inventory.js';
import { readList, writeList } from '../src/shared/list-file.js';
import { read } from '../src/shared/text.js';
import { tempDir, waitFor } from './helpers/harness.js';
import { dst, finished, link, make, solo, store, open } from './helpers/setup.js';

async function started(options = {}) {
  const { server, shutdown } = createApp({ dataDir: tempDir(), ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const call = async (name, body) => { const r = await fetch(`http://127.0.0.1:${port}/api/${name}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } }); return { ok: r.ok, ...await r.json() }; };
  return { port, call, stop: async () => { await shutdown(); server.closeAllConnections(); server.close(); } };
}
/** How many connections to a server were made by MongoMan and are still open. */
const ours = async (server) => (await server.client.db('admin').aggregate([{ $currentOp: { allUsers: true, idleConnections: true } }]).toArray()).filter((o) => /mongoman/i.test(o.appName ?? '')).length;

test('a letter split between two parts of a request arrives whole', async () => {
  const { port, call, stop } = await started();
  try {
    await solo.client.db('shop').createCollection('words');
    await call('connect', { side: 'source', uri: solo.uri });
    await call('explore/unlock', { side: 'source', on: true });
    const body = Buffer.from(JSON.stringify({ side: 'source', db: 'shop', name: 'words', text: '{ "t": "₹ नमस्ते 🎉" }' }));
    const cut = body.indexOf(Buffer.from('₹')) + 1;
    const status = await new Promise((done, fail) => {
      const req = http.request({ port, host: '127.0.0.1', path: '/api/explore/insert', method: 'POST', headers: { 'x-mongoman': '1', 'content-length': body.length } }, (res) => { res.resume(); done(res.statusCode); }).on('error', fail);
      req.write(body.subarray(0, cut));
      setTimeout(() => req.end(body.subarray(cut)), 100);
    });
    assert.equal(status, 200);
    assert.equal((await solo.client.db('shop').collection('words').findOne()).t, '₹ नमस्ते 🎉');
  } finally { await stop(); }
});

test('numbers in shell style keep every digit', () => {
  assert.equal(read('NumberLong(9007199254740993)').toString(), '9007199254740993');
  assert.equal(read('NumberLong( -9007199254740993 )').toString(), '-9007199254740993');
  assert.equal(read('NumberLong("9007199254740993")').toString(), '9007199254740993');
  assert.equal(read('NumberDecimal(0.12345678901234567890123)').toString(), '0.12345678901234567890123');
  assert.equal(read('NumberInt(5)').valueOf(), 5);
  assert.equal(read('Date(1700000000000)').getTime(), 1700000000000);
});

test('an export whose folder disappears fails, and the app goes on', async () => {
  await solo.client.db('one').collection('a').insertOne({ a: 1 });
  await solo.client.db('two').collection('b').insertOne({ b: 1 });
  const source = await link(solo, 'source');
  const items = (await inventory(source.client)).filter((c) => ['one', 'two'].includes(c.db));
  const job = new ExportJob({ link: source, items, format: 'json', folder: tempDir(), filter: '' });
  fs.rmSync(job.folder, { recursive: true });
  fs.writeFileSync(job.folder, 'in the way');
  await job.start().done;
  assert.equal(job.state.status, 'failed');
  assert.ok(job.state.items.every((r) => r.phase === 'failed' && r.error));
});

test('a move whose progress can\'t be saved stops, and can be resumed', async () => {
  await solo.client.db('shop').collection('users').insertMany([{ a: 1 }, { a: 2 }]);
  const job = await make(solo);
  const said = [];
  job.print = (m) => said.push(m);
  job.store = { file: (...a) => store.file(...a), save() { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); } };
  await finished(job.start(), 'failed');
  assert.ok(said.some((m) => /couldn't be saved/.test(m)));
  assert.equal(store.load(job.state.id).status, 'copying', 'the last good checkpoint is still there');
});

test('old connection trouble doesn\'t count once work is going again', async () => {
  const job = { checkStop() {}, log() {} };
  const broken = () => Object.assign(new Error('gone'), { name: 'MongoNetworkError' });
  let runs = 0;
  await withRetry(job, async (recovered) => { runs++; if (runs <= 3) { recovered(); throw broken(); } }, 2);
  assert.equal(runs, 4);
  await assert.rejects(withRetry(job, async () => { throw broken(); }, 2), /gone/);
});

test('a half written line at the end of the list of changes is cut off', () => {
  const file = path.join(tempDir(), 'x.changes');
  const size = (text, appliedOffset = 0) => { fs.writeFileSync(file, text); const s = new Sync({ store: { file: () => file }, state: { id: 'x', items: [], appliedOffset } }); return [s.size, fs.readFileSync(file, 'utf8').length, s.job.state.appliedOffset]; };
  assert.deepEqual(size('0 abc\n0 def\n0 gh'), [12, 12, 0]);
  assert.deepEqual(size('0 abc\n', 6), [6, 6, 6]);
  assert.deepEqual(size('0 ab', 4), [0, 0, 0]);
  assert.deepEqual(size(''), [0, 0, 0]);
  assert.deepEqual(size(`0 abc\n${'x'.repeat(200_000)}`), [6, 6, 0]);
});

test('a list is saved even if another program locks the file for a moment', (t) => {
  const file = path.join(tempDir(), 'list.json');
  writeList(file, [1]);
  const rename = fs.renameSync;
  let tries = 0;
  t.mock.method(fs, 'renameSync', (...a) => { if (++tries < 4) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return rename(...a); });
  writeList(file, [1, 2]);
  assert.equal(tries, 4);
  assert.deepEqual(readList(file), [1, 2]);
});

test('a failed restore leaves no half filled collection, also when a file mixes them', async () => {
  const { gunzipSync } = await import('node:zlib');
  for (const name of ['a', 'b']) await solo.client.db('shop').collection(name).insertMany([{ n: 1 }, { n: 2 }]);
  const source = await link(solo, 'source');
  const items = (await inventory(source.client)).filter((c) => c.db === 'shop');
  const backup = new BackupJob({ link: source, items, label: 'shop', folder: tempDir() });
  await backup.start().done;
  // The start of the file, then a few documents of each collection, and neither of them finished.
  const whole = gunzipSync(fs.readFileSync(backup.state.file));
  const end = Buffer.from([255, 255, 255, 255]);
  const part = (name) => [BSON.serialize({ db: 'shop', collection: name, EOF: false, CRC: Long.ZERO }), BSON.serialize({ _id: name }), end];
  const file = path.join(tempDir(), 'mixed.archive');
  fs.writeFileSync(file, Buffer.concat([whole.subarray(0, whole.indexOf(end) + 4), ...part('a'), ...part('b')]));
  await dst.client.db('shop').collection('mine').insertOne({ mine: true });
  const target = await link(dst, 'target');
  const restore = new RestoreJob({ link: target, file });
  await restore.start().done;
  assert.equal(restore.state.status, 'failed');
  assert.deepEqual((await dst.client.db('shop').listCollections().toArray()).map((c) => c.name), ['mine']);
});

test('a finished move can be compared after connecting again, but only between its own servers', async () => {
  const { call, stop } = await started();
  try {
    await solo.client.db('shop').collection('users').insertMany([{ a: 1 }, { a: 2 }]);
    await call('connect', { side: 'source', uri: solo.uri });
    await call('connect', { side: 'target', uri: dst.uri });
    assert.equal((await call('start', { items: ['shop.users'], clash: 'skip' })).ok, true);
    await waitFor(async () => (await call('state')).job.status === 'copied', 'the move', 20000);
    await call('connect', { side: 'source', uri: solo.uri });
    await call('connect', { side: 'target', uri: dst.uri });
    assert.equal((await call('verify', { mode: 'full' })).ok, true);
    let verify;
    await waitFor(async () => { ({ verify } = (await call('state')).job); return verify.status !== 'running'; }, 'the comparison', 20000);
    assert.equal(verify.report?.ok, true, JSON.stringify(verify));
    assert.equal((await call('swap', {})).source.type, 'replicaSet');
    assert.match((await call('verify', { mode: 'full' })).title, /two servers of this move/);
  } finally { await stop(); }
});

/** A server that answers slowly, so there's time for something else to happen. */
async function slowly(server, delay, run) {
  const { hostname, port } = new URL(server.uri);
  const gate = net.createServer((a) => {
    const b = net.connect(Number(port), hostname);
    a.on('data', (d) => b.write(d)).on('error', () => b.destroy()).on('close', () => b.destroy());
    b.on('data', (d) => setTimeout(() => a.writable && a.write(d), delay)).on('error', () => a.destroy()).on('close', () => a.destroy());
  });
  await new Promise((r) => gate.listen(0, '127.0.0.1', r));
  try { return await run(`mongodb://127.0.0.1:${gate.address().port}/?directConnection=true`); } finally { gate.close(); }
}

test('a move doesn\'t start when a server was replaced during the checks', async (t) => {
  const { call, stop } = await started();
  try {
    await solo.client.db('shop').collection('users').insertMany([{ a: 1 }, { a: 2 }]);
    await call('connect', { side: 'source', uri: solo.uri });
    await call('connect', { side: 'target', uri: dst.uri });
    const { create } = Job;
    t.mock.method(Job, 'create', async (options) => {
      const job = await create.call(Job, options);
      assert.equal((await call('connect', { side: 'target', uri: dst.uri })).ok, true);
      return job;
    });
    assert.match((await call('start', { items: ['shop.users'], clash: 'skip' })).title, /Something changed/);
    assert.equal((await call('state')).job, null);
    assert.deepEqual(Object.keys(await call('jobs')), ['ok'], 'the refused move isn\'t kept');
  } finally { await stop(); }
});

test('a backup that starts while another server is connecting isn\'t cut off', () => slowly(dst, 150, async (slow) => {
  const { call, stop } = await started();
  try {
    const shop = solo.client.db('shop').collection('users');
    for (let i = 0; i < 10; i++) await shop.insertMany(Array.from({ length: 1000 }, (_, a) => ({ a, text: randomBytes(3000).toString('base64') })));
    await call('connect', { side: 'source', uri: solo.uri });
    const other = call('connect', { side: 'source', uri: slow });
    await sleep(50);
    assert.equal((await call('backup', { side: 'source', folder: tempDir(), db: 'shop' })).ok, true);
    assert.match((await other).title, /busy with a backup/);
    let task;
    await waitFor(async () => { ({ task } = await call('state')); return task.status !== 'running'; }, 'the backup', 30000);
    assert.equal(task.status, 'done', JSON.stringify(task.error));
  } finally { await stop(); }
}));

test('the backup folder of a bulk change is the one that opens', async () => {
  const shown = [];
  const { call, stop } = await started({ show: (f) => shown.push(f), reveal: (f) => shown.push(f) });
  try {
    await solo.client.db('shop').collection('users').insertMany([{ a: 1 }, { a: 2 }]);
    await call('connect', { side: 'source', uri: solo.uri });
    await call('explore/unlock', { side: 'source', on: true });
    const folder = tempDir();
    const r = await call('bulk/start', { side: 'source', db: 'shop', name: 'users', action: 'delete', expect: 2, backup: true, folder, confirm: 'users' });
    assert.equal(r.ok, true, JSON.stringify(r));
    let task;
    await waitFor(async () => { ({ task } = await call('state')); return task.status !== 'running'; }, 'deleting', 20000);
    assert.equal(task.status, 'done', JSON.stringify(task.error));
    await call('task/open', {});
    await call('task/reveal', {});
    assert.deepEqual(shown, [path.dirname(task.file), task.file]);
  } finally { await stop(); }
});

test('a backup or export is shown in its folder, and nothing else can be', async () => {
  const shown = [];
  const { call, stop } = await started({ reveal: (f) => shown.push(f) });
  const finished = async () => { let task; await waitFor(async () => { ({ task } = await call('state')); return task.status !== 'running'; }, 'the task', 20000); assert.equal(task.status, 'done', JSON.stringify(task.error)); return task; };
  try {
    assert.match((await call('task/reveal', {})).title, /isn't there/);
    await solo.client.db('shop').collection('users').insertOne({ a: 1 });
    await solo.client.db('shop').collection('orders').insertOne({ a: 1 });
    await call('connect', { side: 'source', uri: solo.uri });
    const folder = tempDir();
    await call('export', { side: 'source', items: ['shop.users'], format: 'csv', folder });
    const one = await finished();
    await call('task/reveal', {});
    assert.equal(shown.at(-1), path.join(one.folder, one.items[0].file));
    await call('task/clear', {});
    await call('export', { side: 'source', items: ['shop.users', 'shop.orders'], format: 'csv', folder });
    const two = await finished();
    await call('task/reveal', {});
    assert.equal(path.resolve(shown.at(-1)), path.resolve(two.folder));
    await call('task/clear', {});
    await call('backup', { side: 'source', folder });
    const { file } = await finished();
    const before = shown.length;
    assert.match((await call('backups/reveal', { file: import.meta.filename })).title, /isn't there/);
    assert.match((await call('backups/reveal', {})).title, /isn't there/);
    fs.rmSync(file);
    assert.match((await call('task/reveal', {})).title, /isn't there/);
    assert.equal(shown.length, before);
  } finally { await stop(); }
});

test('the file manager gets names with spaces and commas whole', () => {
  const [, args, options] = revealCommand('C:\\My backups\\Shop, all databases.archive.gz', 'win32');
  assert.deepEqual(args, ['/select,"C:\\My backups\\Shop, all databases.archive.gz"']);
  assert.equal(options.windowsVerbatimArguments, true);
  assert.deepEqual(revealCommand('/b/Shop, all.gz', 'darwin'), ['open', ['-R', '/b/Shop, all.gz']]);
  assert.match(revealCommand('/b/Shop, all.gz', 'linux')[1].at(-2), /^array:string:file:\/\/\/.*Shop%2C%20all\.gz$/);
});

test('closing the app ends the connections that Health opened', async () => {
  const dataDir = tempDir();
  const keeper = { put: async (id, key) => key, get: async (id, note) => note };
  // Those of earlier tests go first. The driver adds one to each after 10 seconds, which would look like Health's.
  await Promise.all(open.map((l) => l.client.close()));
  await waitFor(async () => await ours(dst) === 0, 'earlier connections to close', 10000);
  const { call, stop } = await started({ dataDir, keeper });
  let stopped = false;
  try {
    await call('connect', { side: 'source', uri: dst.uri, save: 'Health only' });
    await call('disconnect', { side: 'source' });
    await waitFor(async () => await ours(dst) === 0, 'the first connection to close', 10000);
    await waitFor(async () => Object.values(await call('health', {})).some((c) => c.state === 'ok'), 'health', 15000);
    assert.ok(await ours(dst) > 0);
    await stop(); stopped = true;
    await waitFor(async () => await ours(dst) === 0, 'Health to let go', 10000);
  } finally { if (!stopped) await stop(); }
});
