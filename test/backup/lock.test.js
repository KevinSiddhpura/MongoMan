import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { BackupJob, CheckJob, inspectBackup, listBackups, RestoreJob, UnlockJob, verifyBackup } from '../../src/backup/backup.js';
import { isLocked, locker, unlocker } from '../../src/backup/lock.js';
import { inventory } from '../../src/shared/inventory.js';
import { tempDir } from '../helpers/harness.js';
import { dst, link, solo } from '../helpers/setup.js';

const PASSWORD = 'correct horse é';
async function lock(contents, cut = 10_000) {
  const file = path.join(tempDir(), 'x.locked');
  const chunks = [];
  for (let i = 0; i < contents.length; i += cut) chunks.push(contents.subarray(i, i + cut));
  await pipeline(Readable.from(chunks), await locker(PASSWORD), fs.createWriteStream(file));
  return file;
}
async function unlock(file, password = PASSWORD) {
  const { start, stream } = await unlocker(file, password);
  const out = [];
  await pipeline(fs.createReadStream(file, { start }), stream, async (source) => { for await (const c of source) out.push(c); });
  return Buffer.concat(out);
}
async function backup(password = null) {
  const db = solo.client.db('shop');
  await db.collection('users').insertMany(Array.from({ length: 2000 }, (_, _id) => ({ _id, text: randomBytes(60).toString('hex') })));
  await db.collection('orders').insertMany([{ _id: 1, secretWord: 'marmalade' }]);
  await solo.client.db('blog').collection('posts').insertOne({ _id: 1 });
  await db.createCollection('few', { viewOn: 'users', pipeline: [{ $limit: 3 }] });
  const source = await link(solo, 'source');
  const job = new BackupJob({ link: source, items: await inventory(source.client), label: 'shop', folder: tempDir(), password }).start();
  await job.done;
  assert.equal(job.state.status, 'done', JSON.stringify(job.state.error));
  assert.doesNotMatch(JSON.stringify(job.view()), /correct horse/);
  return job.file;
}
const finish = async (job) => { await job.start().done; return job.state; };

test('everything comes back the same, whatever its size', async () => {
  for (const size of [0, 1, 65535, 65536, 65537, 131072, 300_000]) {
    const contents = randomBytes(size);
    const file = await lock(contents);
    assert.equal(isLocked(file), true);
    assert.equal(fs.statSync(file).size, 64 + size + 16 * Math.max(1, Math.ceil(size / 65536)));
    assert.equal(Buffer.compare(await unlock(file), contents), 0, String(size));
  }
});

test('an accent typed in two pieces is the same password', async () => {
  const file = await lock(Buffer.from('hello'));
  assert.equal((await unlock(file, PASSWORD.normalize('NFD'))).toString(), 'hello');
});

test('a wrong password, a change, a swap and a cut are all noticed', async () => {
  const file = await lock(randomBytes(200_000));
  const good = fs.readFileSync(file);
  const other = async (bytes) => { const f = path.join(tempDir(), 'y.locked'); fs.writeFileSync(f, bytes); return unlock(f); };
  await assert.rejects(unlock(file, 'correct horse e'), { title: /doesn't open/ });
  await assert.rejects(unlock(file, ''), { title: /is locked/ });
  const piece = 65536 + 16;
  for (const at of [70, 64 + piece + 5, good.length - 1]) { const bad = Buffer.from(good); bad[at] ^= 1; await assert.rejects(other(bad), { title: /damaged/ }, `byte ${at}`); }
  // Whole pieces taken away from the end, or put in another order.
  await assert.rejects(other(good.subarray(0, 64 + 2 * piece)), { title: /damaged/ });
  await assert.rejects(other(Buffer.concat([good.subarray(0, 64), good.subarray(64 + piece, 64 + 2 * piece), good.subarray(64, 64 + piece), good.subarray(64 + 2 * piece)])), { title: /damaged/ });
  await assert.rejects(other(good.subarray(0, 30)), { title: /damaged/ });
  await assert.rejects(other(good.subarray(0, 64)), { title: /damaged/ });
  await assert.rejects(locker('short'), { title: /too short/ });
});

test('a locked backup shows nothing without its password, and restores with it', async () => {
  const file = await backup(PASSWORD);
  assert.match(file, /\.archive\.gz\.locked$/);
  const listed = listBackups([file]).find((b) => b.file === file);
  assert.deepEqual([listed.locked, listed.name.includes('archive')], [true, false]);
  assert.equal(await inspectBackup(file), null);
  await assert.rejects(inspectBackup(file, 'wrong password'), { title: /doesn't open/ });
  assert.equal((await inspectBackup(file, PASSWORD)).length, 4);
  await verifyBackup(file, PASSWORD);
  const target = await link(dst, 'target');
  assert.equal((await finish(new RestoreJob({ link: target, file, password: 'wrong password' }))).status, 'failed');
  assert.deepEqual((await dst.client.db().admin().listDatabases()).databases.filter((d) => ['shop', 'blog'].includes(d.name)), []);
  const state = await finish(new RestoreJob({ link: target, file, password: PASSWORD }));
  assert.equal(state.status, 'done', JSON.stringify(state));
  assert.equal(await dst.client.db('shop').collection('users').countDocuments(), 2000);
});

test('an unlocked copy is an ordinary backup, and never replaces a file', async () => {
  const file = await backup(PASSWORD);
  const state = await finish(new UnlockJob({ file, password: PASSWORD }));
  assert.equal(state.status, 'done', JSON.stringify(state));
  assert.equal(state.file, file.replace(/\.locked$/, ''));
  assert.ok(gunzipSync(fs.readFileSync(state.file)).includes('marmalade'));
  await verifyBackup(state.file);
  assert.throws(() => new UnlockJob({ file, password: PASSWORD }), { title: /already/ });
  assert.throws(() => new UnlockJob({ file: state.file, password: PASSWORD }), { title: /isn't locked/ });
  assert.deepEqual(fs.readdirSync(path.dirname(file)).length, 2);
});

test('checking a backup tells whether it\'s whole', async () => {
  const file = await backup();
  const state = await finish(new CheckJob({ file }));
  assert.equal(state.status, 'done', JSON.stringify(state));
  assert.deepEqual(Object.fromEntries(state.items.map((i) => [i.ns, [i.phase, i.done]])), { 'blog.posts': ['done', 1], 'shop.few': ['done', 0], 'shop.orders': ['done', 1], 'shop.users': ['done', 2000] });
  const bytes = fs.readFileSync(file);
  bytes[Math.floor(bytes.length / 2)] ^= 0xff;
  fs.writeFileSync(file, bytes);
  const bad = await finish(new CheckJob({ file }));
  assert.equal(bad.status, 'failed');
  assert.match(bad.error.title, /damaged/);
});

test('only the chosen collections are put back', async () => {
  const file = await backup();
  const target = await link(dst, 'target');
  const state = await finish(new RestoreJob({ link: target, file, only: ['shop.orders', 'shop.few'], rename: { shop: 'part' } }));
  assert.equal(state.status, 'done', JSON.stringify(state));
  assert.deepEqual(state.items.map((i) => i.ns).sort(), ['part.few', 'part.orders']);
  assert.deepEqual((await dst.client.db('part').listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort(), ['few', 'orders']);
  assert.equal((await dst.client.db('blog').listCollections().toArray()).length, 0);
  assert.throws(() => new RestoreJob({ link: target, file, only: [] }), { title: /at least one/ });
  assert.match((await finish(new RestoreJob({ link: target, file, only: ['shop.nope'] }))).error.title, /aren't in this backup/);
});
