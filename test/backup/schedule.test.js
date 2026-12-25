import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { inspectBackup, listBackups, verifyBackup } from '../../src/backup/backup.js';
import { nextRun, Schedules, tally } from '../../src/backup/schedule.js';
import { Vault } from '../../src/servers/vault.js';
import { connect } from '../../src/shared/connection.js';
import { startMongod, tempDir } from '../helpers/harness.js';

let server; let uri;
const made = [];
before(async () => { server = await startMongod(); uri = server.uri; await server.client.db('shop').collection('orders').insertMany(Array.from({ length: 50 }, (_, n) => ({ n }))); await server.client.db('blog').collection('posts').insertOne({}); });
after(async () => { await Promise.all(made.map((s) => s.stop())); await server?.stop(); });

const at = (...a) => new Date(...a).getTime();
const entry = { id: 'c1', name: 'Shop', hasPassword: false, remembered: false };
const saved = { list: () => [entry], name: () => 'Shop', open: async () => uri };
function setup({ dir = tempDir(), start = at(2026, 0, 5, 12), connections = saved, ...rest } = {}) {
  const clock = { now: start };
  const s = new Schedules(dir, connections, { now: () => clock.now, tick: 1e9, ...rest });
  made.push(s);
  return { s, clock, dir };
}
const daily = (folder, more) => ({ connection: 'c1', db: null, folder, every: 'day', at: '02:00', weekday: null, keep: null, ...more });
const files = (folder) => fs.readdirSync(folder).sort();

test('the next time is worked out in local time', () => {
  assert.equal(nextRun({ every: 'day', at: '02:00' }, at(2026, 0, 5, 1, 59)), at(2026, 0, 5, 2));
  assert.equal(nextRun({ every: 'day', at: '02:00' }, at(2026, 0, 5, 2)), at(2026, 0, 6, 2));
  assert.equal(nextRun({ every: 'week', at: '09:30', weekday: 1 }, at(2026, 0, 5, 9, 30)), at(2026, 0, 12, 9, 30)); // A Monday
  assert.equal(nextRun({ every: 'week', at: '09:30', weekday: 0 }, at(2026, 11, 29)), at(2027, 0, 3, 9, 30));
  assert.equal(nextRun({ every: 'hours' }, at(2026, 0, 5)), at(2026, 0, 5, 6));
});

test('runs when due, keeps the newest, and only deletes what it made', async () => {
  const folder = tempDir();
  const { s, clock } = setup();
  fs.writeFileSync(path.join(folder, 'Shop, all databases 2020-01-01 00.00.00.archive.gz'), 'mine');
  await s.save(daily(folder, { keep: 2 }));
  assert.equal(s.check(), null, 'not due yet');
  for (let day = 6; day <= 9; day++) { clock.now = at(2026, 0, day, 2, 0, 1); await s.check(); }
  const [v] = s.view();
  assert.equal(v.last.ok, true);
  assert.equal(v.last.warning, undefined);
  assert.equal(v.kept, 2);
  assert.equal(v.next, at(2026, 0, 10, 2));
  assert.equal(files(folder).length, 3);
  assert.equal(listBackups(s.files()).filter((b) => b.file.startsWith(folder)).length, 2, 'they are listed wherever they were saved');
  assert.ok(files(folder)[0].includes('2020-01-01'), 'a file it did not make is left alone');
  assert.deepEqual((await inspectBackup(v.last.file)).map((c) => c.db).sort(), ['blog', 'shop']);
  await verifyBackup(v.last.file);
  await s.save({ ...daily(folder, { keep: 1, db: 'blog' }), id: v.id });
  clock.now = at(2026, 0, 10, 2); await s.check();
  assert.equal(files(folder).length, 4, 'after choosing another database, the earlier backups stay');
  s.remove(v.id);
  assert.equal(files(folder).length, 4, 'removing a schedule keeps its backups');
});

test('shows how much was found and saved, while it runs and afterwards', async () => {
  let go;
  const gate = new Promise((r) => { go = r; });
  const { s, clock } = setup({ open: async (u) => { await gate; return connect(u, { role: 'source' }); } });
  await s.save(daily(tempDir()));
  assert.equal(s.view()[0].running, null);
  clock.now = at(2026, 0, 6, 2);
  const done = s.check();
  assert.deepEqual(s.view()[0].running, { step: 'connecting', bytes: 0, found: null, documents: 0, collections: null, finished: 0 });
  go();
  const seen = [];
  let over = false;
  done.then(() => { over = true; });
  while (!over) { const { running } = s.view()[0]; if (running?.step === 'saving') seen.push(running); await new Promise((r) => { setImmediate(r); }); }
  assert.ok(seen.length > 0);
  assert.ok(seen.every((r) => r.found === 51 && r.collections === 2 && r.documents <= 51));
  const [v] = s.view();
  assert.equal(v.running, null);
  assert.deepEqual([v.last.found, v.last.documents], [51, 51]);
});

test('says so when a server gives no count, and never found fewer than it saved', () => {
  const row = (total, done, more) => ({ type: 'collection', phase: 'done', total, done, ...more });
  assert.deepEqual(tally([row(5, 5), row(null, 0, { type: 'view' })]), { found: 5, documents: 5, collections: 2, finished: 2 });
  assert.deepEqual(tally([row(5, 5), row(null, 3, { phase: 'running' })]), { found: null, documents: 8, collections: 2, finished: 1 });
  assert.equal(tally([row(5, 7)]).found, 7, 'a document was added in the meantime');
});

test('a missed backup runs once after opening again, and pausing stops it', async () => {
  const folder = tempDir();
  const first = setup();
  await first.s.save(daily(folder, { db: 'shop' }));
  await first.s.stop();
  const { s } = setup({ dir: first.dir, start: at(2026, 0, 20, 15) });
  await s.check();
  assert.equal(s.check(), null, 'two weeks away still means one backup');
  assert.equal(files(folder).length, 1);
  assert.deepEqual((await inspectBackup(s.view()[0].last.file)).map((c) => c.db), ['shop']);
  const { id } = s.view()[0];
  s.turn(id, false);
  s.now = () => at(2026, 1, 20);
  assert.equal(s.check(), null);
  s.turn(id, true);
  assert.equal(s.view()[0].next, at(2026, 1, 20, 2), 'turning it on again does not make up for the pause');
});

test('a failure is tried three times, never deletes anything, and shows no password', async () => {
  const folder = tempDir();
  let broken = false;
  const told = [];
  const { s, clock } = setup({ notify: (n) => told.push(n), connections: { ...saved, open: async () => (broken ? 'mongodb://me:hunter2@127.0.0.1:1/' : uri) } });
  await s.save(daily(folder, { keep: 1 }));
  clock.now = at(2026, 0, 6, 2); await s.check();
  broken = true;
  s.open = async (u) => { throw new Error(`could not reach ${u}`); };
  clock.now = at(2026, 0, 7, 2); await s.check();
  assert.equal(s.view()[0].next, clock.now + 600_000);
  clock.now += 600_000; await s.check();
  assert.deepEqual(told, [], 'it may still work out by itself');
  clock.now += 600_000; await s.check();
  assert.equal(told.length, 1);
  assert.equal(told[0].title, 'An automatic backup didn\'t work');
  assert.match(told[0].text, /^All databases on Shop: /);
  assert.doesNotMatch(JSON.stringify(told), /hunter2/);
  const [v] = s.view();
  assert.equal(v.next, at(2026, 0, 8, 2));
  assert.equal(v.last.ok, false);
  assert.doesNotMatch(JSON.stringify(v), /hunter2/);
  assert.doesNotMatch(fs.readFileSync(s.file, 'utf8'), /hunter2/);
  assert.equal(files(folder).length, 1);
});

test('closing during a backup leaves nothing half done, and it is still due', async () => {
  const folder = tempDir();
  const { s, clock, dir } = setup();
  await s.save(daily(folder));
  clock.now = at(2026, 0, 6, 2);
  s.check();
  await s.stop();
  assert.deepEqual(files(folder), []);
  assert.ok(setup({ dir }).s.view()[0].next <= clock.now);
});

test('damage in a backup is noticed, and wrong choices are refused', async () => {
  const folder = tempDir();
  const { s, clock } = setup();
  await s.save(daily(folder));
  clock.now = at(2026, 0, 6, 2); await s.check();
  const { file } = s.view()[0].last;
  const bytes = fs.readFileSync(file);
  fs.writeFileSync(file, bytes.subarray(0, bytes.length - 40));
  await assert.rejects(() => verifyBackup(file), { title: /damaged/ });
  const no = (patch, title) => assert.rejects(s.save(daily(folder, patch)), { title });
  await no({ at: '25:00' }, /time/); await no({ every: 'week' }, /day/); await no({ keep: 0 }, /how many/); await no({ folder: 'relative' }, /folder/); await no({ connection: 'x' }, /saved connection/);
  const locked = setup({ connections: { ...saved, list: () => [{ ...entry, hasPassword: true }] } });
  await assert.rejects(locked.s.save(daily(folder)), { title: /isn't remembered/ });
});

test('a schedule can lock its backups, with a password only the vault knows', async () => {
  const dir = tempDir(); const folder = tempDir();
  const vault = new Vault(dir, { put: async (id, key) => key, get: async (id, note) => note });
  const { s, clock } = setup({ dir, connections: { ...saved, vault } });
  await assert.rejects(s.save(daily(folder, { locked: true })), { title: /Choose a password/ });
  await assert.rejects(s.save(daily(folder, { locked: true, password: 'short' })), { title: /too short/ });
  assert.equal(s.view().length, 0);
  await s.save(daily(folder, { locked: true, password: 'marmalade jar', keep: 1 }));
  const { id } = s.view()[0];
  assert.equal(s.view()[0].locked, true);
  for (const name of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), /marmalade/, name);
  clock.now = at(2026, 0, 6, 2); await s.check();
  assert.equal(s.view()[0].last.ok, true, JSON.stringify(s.view()));
  const first = s.view()[0].last.file;
  await verifyBackup(first, 'marmalade jar');
  // Another setting changes nothing about the password, and old ones are tidied up after the new one was opened.
  await s.save({ ...daily(folder, { locked: true, keep: 1, at: '03:00' }), id });
  clock.now = at(2026, 0, 7, 3, 0, 1); await s.check();
  assert.equal(s.view()[0].last.warning, undefined);
  assert.equal(fs.existsSync(first), false);
  assert.equal(files(folder).length, 1);
  // Never an open backup when it was meant to be locked.
  vault.remove(`backup:${id}`);
  await s.runNow(id); while (s.running) await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(s.view()[0].last.ok, false);
  assert.match(s.view()[0].last.problem.title, /can't be opened/);
  assert.equal(files(folder).length, 1);
  await s.save({ ...daily(folder), id });
  clock.now = at(2026, 0, 8, 3); await s.check();
  assert.match(s.view()[0].last.file, /\.archive\.gz$/);
});
