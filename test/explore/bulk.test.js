import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Int32 } from 'mongodb';
import { createApp } from '../../src/app.js';
import { inspectBackup } from '../../src/backup/backup.js';
import { BulkJob, preview } from '../../src/explore/bulk.js';
import { tempDir } from '../helpers/harness.js';
import { link, rs, solo } from '../helpers/setup.js';

const at = { db: 'shop', name: 'orders' };
const orders = () => rs.client.db('shop').collection('orders');
const all = () => orders().find().sort({ _id: 1 }).toArray();
const is = (field, value) => ({ rules: [{ field, op: 'is', value }] });
const set = (field, kind, value) => ({ op: 'set', field, kind, value });
const fails = (work, title) => assert.rejects(async () => work(), (e) => { assert.match(e.title ?? String(e), title); return true; });
async function run(l, action, search, changes, more = {}) {
  const { matched } = await preview(l, { ...at, action, ...search, changes });
  const job = new BulkJob({ link: l, ...at, action, search, changes, expect: matched, ...more });
  await job.start().done;
  return job.view();
}
const seed = (n = 1200) => orders().insertMany(Array.from({ length: n }, (_, i) => ({ _id: i, n: new Int32(i), city: i % 2 ? 'Pune' : 'Surat', address: { zip: String(i) } })));

test('a preview changes nothing and shows exactly what the change then does', async () => {
  const l = await link(rs, 'target');
  await seed();
  const changes = [set('status', 'text', '$city'), set('address.country', 'text', 'India'), { op: 'add', field: 'n', value: '10' }, { op: 'rename', field: 'city', to: 'town' }, set('at', 'date', '2026-01-31')];
  const before = await all();
  const look = await preview(l, { ...at, action: 'edit', ...is('city', 'Pune'), changes });
  assert.equal(look.matched, 600);
  assert.deepEqual(look.notes, []);
  assert.equal(look.examples.length, 3);
  assert.deepEqual(await all(), before);
  const by = Object.fromEntries(look.examples[0].fields.map((f) => [f.field, [f.before, f.after]]));
  assert.deepEqual([by.n, by.status, by.city, by.town], [['1', '11'], [null, '"$city"'], ['"Pune"', null], [null, '"Pune"']]);
  const state = await run(l, 'edit', is('city', 'Pune'), changes);
  assert.deepEqual([state.status, state.changed], ['done', 600], JSON.stringify(state.error));
  const now = await all();
  assert.deepEqual(now[1], { _id: 1, n: 11, address: { zip: '1', country: 'India' }, status: '$city', town: 'Pune', at: new Date('2026-01-31') });
  assert.deepEqual(now[0], before[0], 'documents outside the search stay the same');
});

test('a change that moves documents in or out of the search still touches each one once', async () => {
  const l = await link(rs, 'target');
  await seed();
  const state = await run(l, 'edit', { filter: '{ n: { $gte: 0 } }' }, [{ op: 'add', field: 'n', value: '1' }]);
  assert.equal(state.changed, 1200);
  assert.deepEqual((await all()).map((d) => d.n), Array.from({ length: 1200 }, (_, i) => i + 1));
});

test('changes that would erase something else are refused', async () => {
  const l = await link(rs, 'target');
  await orders().insertMany([{ _id: 1, a: 'text', b: 1, c: 2, list: [{ x: 1 }, { x: 2 }] }, { _id: 2, b: 'word', list: [] }]);
  const no = (changes, title) => fails(() => preview(l, { ...at, action: 'edit', rules: [], changes }), title);
  await no([set('a.b', 'text', 'x')], /a isn't an object/);
  await no([{ op: 'rename', field: 'b', to: 'c' }], /already have a field called c/);
  await no([{ op: 'rename', field: 'list.x', to: 'y' }], /list is a list/);
  await no([set('_id', 'text', 'x')], /_id/);
  await no([set('$a', 'text', 'x')], /can't be used/);
  await no([set('a', 'text', 'x'), { op: 'unset', field: 'a.b' }], /more than once/);
  await no([set('a', 'number', 'ten')], /isn't a number/);
  await no([set('a', 'date', '2026-02-31')], /date/);
  await no([], /what to change/);
  const { notes } = await preview(l, { ...at, action: 'edit', rules: [], changes: [{ op: 'add', field: 'b', value: '1.5' }, set('list.seen', 'flag', 'true')] });
  assert.equal(notes.length, 2);
  const state = await run(l, 'edit', { rules: [] }, [{ op: 'add', field: 'b', value: '1.5' }]);
  assert.equal(state.changed, 1, 'text is not a number, so it stays');
  assert.deepEqual((await all()).map((d) => d.b), [2.5, 'word']);
  // The same rules hold while it runs, for a document that changed after the preview.
  const job = new BulkJob({ link: l, ...at, action: 'edit', search: { rules: [] }, changes: [{ op: 'rename', field: 'b', to: 'c' }], expect: 2 });
  await job.start().done;
  assert.deepEqual((await all()).map((d) => [d.b, d.c]), [[2.5, 2], [undefined, 'word']]);
});

test('deleting makes a checked backup first, and stops if the search finds something else by then', async () => {
  const l = await link(rs, 'target');
  await seed();
  const folder = tempDir();
  const state = await run(l, 'delete', is('city', 'Pune'), null, { backup: true, folder });
  assert.deepEqual([state.status, state.changed, await orders().countDocuments()], ['done', 600, 600]);
  assert.deepEqual((await inspectBackup(state.file)).map((c) => c.name), ['orders']);
  assert.match(state.file, /shop\.orders before deleting/);
  const late = new BulkJob({ link: l, ...at, action: 'delete', search: { rules: [] }, expect: 599 });
  await late.start().done;
  assert.match(late.state.error.title, /changed since the preview/);
  const broken = new BulkJob({ link: l, ...at, action: 'delete', search: { rules: [] }, expect: 600, backup: true, folder: `${folder}/nowhere` });
  await broken.start().done;
  assert.equal(broken.state.status, 'failed');
  assert.equal(await orders().countDocuments(), 600, 'without its backup nothing is deleted');
});

test('stopping and failing halfway tell how much was done', async () => {
  const l = await link(rs, 'target');
  await seed(3000);
  const job = new BulkJob({ link: l, ...at, action: 'delete', search: { rules: [] }, expect: 3000 });
  let batches = 0;
  const check = job.check.bind(job);
  job.check = () => { if (job.state.step === 'changing' && ++batches === 3) job.cancel(); check(); };
  await job.start().done;
  assert.deepEqual([job.state.status, job.state.changed, await orders().countDocuments()], ['cancelled', 1000, 2000]);
  await rs.client.db('shop').command({ collMod: 'orders', validator: { $or: [{ _id: { $lt: 1700 } }, { status: { $exists: false } }] } });
  const state = await run(l, 'edit', { rules: [] }, [set('status', 'text', 'x')]);
  assert.equal(state.status, 'failed');
  assert.match(state.error.title, /rules/);
  assert.equal(state.atLeast, true, 'MongoDB does not count the ones just before the refused document');
  assert.ok(state.changed > 0 && state.changed <= await orders().countDocuments({ status: 'x' }));
});

test('the app asks for permission and the name before it starts, and views are refused', async () => {
  await solo.client.db('shop').collection('orders').insertMany([{ a: 1 }, { a: 2 }]);
  await solo.client.db('shop').createCollection('seen', { viewOn: 'orders', pipeline: [] });
  const lines = [];
  const { server, shutdown } = createApp({ dataDir: tempDir(), log: (t) => lines.push(t) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const q = { side: 'source', ...at, action: 'edit', rules: [], changes: [set('a', 'text', 'private words')] };
  try {
    await call('connect', { side: 'source', uri: solo.uri });
    assert.match((await call('bulk/start', { ...q, expect: 2, confirm: 'orders' })).title, /turned off/);
    await call('explore/unlock', { side: 'source', on: true });
    assert.match((await call('bulk/preview', { ...q, name: 'seen' })).title, /view/);
    assert.equal((await call('bulk/preview', q)).matched, 2);
    assert.match((await call('bulk/start', { ...q, expect: 2, confirm: 'order' })).title, /name to confirm/);
    assert.equal((await call('bulk/start', { ...q, expect: 2, confirm: 'orders' })).kind, 'edit');
    let task;
    do { ({ task } = await call('state')); } while (task.status === 'running');
    assert.deepEqual([task.status, task.changed], ['done', 2]);
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(lines.some((t) => /2 documents changed/.test(t)), lines.join('\n'));
    assert.doesNotMatch(lines.join(), /private words/);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});
