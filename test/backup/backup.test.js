import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Int32 } from 'mongodb';
import { backupFolder, BackupJob, Crc64, inspectBackup, listBackups, RestoreJob } from '../../src/backup/backup.js';
import { backupsIn } from '../../src/paths.js';
import { inventory } from '../../src/shared/inventory.js';
import { tempDir } from '../helpers/harness.js';
import { dst, link, solo } from '../helpers/setup.js';

const raw = async (s, db, c) => (await s.client.db(db).collection(c).find({}, { raw: true }).sort({ _id: 1 }).toArray()).map((b) => Buffer.from(b).toString('hex'));
async function seed() {
  const db = solo.client.db('shop');
  await db.createCollection('users', { validator: { email: { $exists: true } } });
  await db.collection('users').insertMany(Array.from({ length: 3000 }, (_, i) => ({ _id: i, email: `u${i}`, pad: 'x'.repeat(100) })));
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('odd').insertOne(new Map([['_id', new Int32(1)], ['b', 1], ['10', 1]]));
  await db.createCollection('empty', { capped: true, size: 4096 });
  await db.createCollection('few', { viewOn: 'users', pipeline: [{ $limit: 3 }] });
}
async function backup(folder = tempDir()) {
  const source = await link(solo, 'source');
  const job = new BackupJob({ link: source, items: await inventory(source.client), label: 'shop', folder }).start();
  await job.done;
  assert.equal(job.state.status, 'done', JSON.stringify(job.state.error));
  return job.file;
}
async function restore(file, options = {}) {
  const job = new RestoreJob({ link: await link(dst, 'target'), file, ...options }).start();
  await job.done;
  return job.state;
}

test('checksums match the CRC-64 standard', () => {
  const crc = new Crc64();
  crc.update(Buffer.from('123456789'));
  assert.equal(crc.value().toUnsigned().toString(16), '995dc9bbdf1939fa');
});

test('a backup restores exactly, under a new name, and never touches what exists', async () => {
  await seed();
  const file = await backup();
  assert.deepEqual((await inspectBackup(file)).map((c) => c.name).sort(), ['empty', 'few', 'odd', 'users']);
  const state = await restore(file);
  assert.equal(state.status, 'done', JSON.stringify(state));
  for (const c of ['users', 'odd']) assert.deepEqual(await raw(dst, 'shop', c), await raw(solo, 'shop', c));
  const out = dst.client.db('shop');
  assert.ok((await out.collection('users').indexes()).some((i) => i.name === 'email_1' && i.unique));
  assert.equal(await out.collection('few').countDocuments(), 3);
  await assert.rejects(out.collection('users').insertOne({ no: 1 }), /validation/);

  await out.collection('users').deleteMany({ _id: { $gt: 0 } });
  const again = await restore(file);
  assert.ok(again.items.every((r) => r.phase === 'skipped'), JSON.stringify(again.items));
  assert.equal(await out.collection('users').countDocuments(), 1);
  assert.equal((await restore(file, { rename: { shop: 'shop_restored' } })).status, 'done');
  assert.equal(await dst.client.db('shop_restored').collection('users').countDocuments(), 3000);
});

test('a damaged backup is refused and leaves nothing half restored', async () => {
  await seed();
  const file = await backup();
  const bytes = fs.readFileSync(file);
  const cut = path.join(tempDir(), 'cut.archive.gz');
  fs.writeFileSync(cut, bytes.subarray(0, bytes.length - 200));
  const state = await restore(cut);
  assert.equal(state.status, 'failed');
  assert.match(state.error.title, /damaged/);
  for (const r of state.items.filter((x) => x.phase !== 'done')) assert.equal((await dst.client.db('shop').listCollections({ name: r.ns.slice(5) }).toArray()).length, 0, r.ns);
  const other = path.join(tempDir(), 'x.archive.gz');
  fs.writeFileSync(other, 'hello there');
  await assert.rejects(inspectBackup(other), /isn't a MongoDB backup/);
});

const tools = process.env.MONGO_TOOLS ?? 'C:/Program Files/MongoDB/Tools/100/bin';
const exe = (name) => ['', '.exe'].map((e) => path.join(tools, name + e)).find((f) => fs.existsSync(f));
test('backups work both ways with the official MongoDB tools', { skip: !exe('mongorestore') && 'the MongoDB tools are not installed' }, async () => {
  await seed();
  const file = await backup();
  const official = spawnSync(exe('mongorestore'), [`--uri=${dst.uri}`, '--gzip', `--archive=${file}`], { encoding: 'utf8', timeout: 30000 });
  assert.equal(official.status, 0, official.stderr);
  assert.deepEqual(await raw(dst, 'shop', 'users'), await raw(solo, 'shop', 'users'));
  assert.equal(await dst.client.db('shop').collection('few').countDocuments(), 3);
  await dst.client.db('shop').dropDatabase();
  const theirs = path.join(tempDir(), 'theirs.archive.gz');
  const dump = spawnSync(exe('mongodump'), [`--uri=${solo.uri}`, '--db=shop', '--gzip', `--archive=${theirs}`], { encoding: 'utf8', timeout: 30000 });
  assert.equal(dump.status, 0, dump.stderr);
  const state = await restore(theirs);
  assert.equal(state.status, 'done', JSON.stringify(state));
  assert.deepEqual(await raw(dst, 'shop', 'users'), await raw(solo, 'shop', 'users'));
});

test('a folder with the old name, Backups, stays in use with everything in it', () => {
  const home = tempDir();
  fs.mkdirSync(path.join(home, 'Backups'));
  fs.writeFileSync(path.join(home, 'Backups', 'shop.archive.gz'), 'mine');
  const elsewhere = backupsIn(home, 'linux');
  assert.equal(path.basename(elsewhere), 'Backups');
  if (process.platform === 'win32') {
    assert.equal(path.basename(backupsIn(home)), 'backups');
    assert.deepEqual(fs.readdirSync(home), ['backups']);
    assert.equal(fs.readFileSync(path.join(elsewhere, 'shop.archive.gz'), 'utf8'), 'mine', 'the old path still works');
  }
  assert.equal(path.basename(backupsIn(tempDir())), 'backups');
  assert.equal(path.basename(backupsIn(path.join(home, 'nowhere'))), 'backups');
});

test('a backup known by two spellings is listed once on Windows', { skip: process.platform !== 'win32' }, () => {
  const file = path.join(tempDir(), 'Shop.archive.gz');
  fs.writeFileSync(file, 'x');
  assert.equal(listBackups([file, file.toUpperCase()]).filter((b) => b.file.toLowerCase() === file.toLowerCase()).length, 1);
});

test('backups go in the backups folder inside the MongoMan folder unless another is chosen', () => {
  assert.equal(backupFolder(), path.join(import.meta.dirname, '..', '..', 'backups'));
});
