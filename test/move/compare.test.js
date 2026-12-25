import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { CompareJob, sideOf } from '../../src/move/compare.js';
import { tempDir, waitFor } from '../helpers/harness.js';
import { dst, link, solo } from '../helpers/setup.js';

async function compare(a, b, mode) {
  const [left, right] = await Promise.all([a, b].map(async ([server, db]) => sideOf(await link(server, 'source'), db, db)));
  const job = new CompareJob({ left, right, mode }).start();
  await job.done;
  return job.state;
}
const docs = (n) => Array.from({ length: n }, (_, _id) => ({ _id, text: `t${_id}` }));

test('two databases that are the same, on two servers or on one', async () => {
  for (const s of [solo, dst]) {
    await s.client.db('shop').collection('users').insertMany(docs(700));
    await s.client.db('shop').collection('users').createIndex({ text: 1 });
  }
  await solo.client.db('copy').collection('users').insertMany(docs(700));
  await solo.client.db('copy').collection('users').createIndex({ text: 1 });
  for (const other of [[dst, 'shop'], [solo, 'copy']]) {
    const state = await compare([solo, 'shop'], other);
    assert.equal(state.status, 'done', JSON.stringify(state));
    assert.equal(state.report.ok, true, JSON.stringify(state.report));
    assert.equal(state.report.results[0].compared, 700);
  }
  await assert.rejects(compare([solo, 'shop'], [solo, 'shop']), { title: /same database/ });
  await assert.rejects(compare([solo, 'shop'], [solo, 'nothing']), { title: /nothing in/ });
});

test('every kind of difference is told, in both directions', async () => {
  const [a, b] = [solo.client.db('shop'), dst.client.db('shop')];
  await a.collection('users').insertMany(docs(10)); await b.collection('users').insertMany([...docs(9).slice(1), { _id: 9, text: 'else' }, { _id: 50 }, { _id: 51 }]);
  await a.collection('mine').insertOne({}); await b.collection('theirs').insertOne({});
  await b.collection('users').createIndex({ text: 1 });
  const { report, onlyFirst, onlySecond } = await compare([solo, 'shop'], [dst, 'shop']);
  assert.equal(report.ok, false);
  assert.deepEqual([onlyFirst, onlySecond], [['mine'], ['theirs']]);
  assert.deepEqual(report.results[0].problems, ['Counts differ: 10 on the first, 11 on the second', '1 missing on the second', '1 with different contents', 'Indexes only on the second: text_1']);
});

test('through the web server: both servers are kept busy, and it can be cancelled', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const call = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  try {
    for (const s of [solo, dst]) await s.client.db('shop').collection('users').insertMany(docs(60_000));
    await call('connect', { side: 'source', uri: solo.uri }); await call('connect', { side: 'target', uri: dst.uri });
    const pair = { left: { side: 'source', db: 'shop' }, right: { side: 'target', db: 'shop' } };
    const begun = await call('compare', pair);
    assert.equal(begun.status, 'running', JSON.stringify(begun));
    assert.match((await call('connect', { side: 'target', uri: dst.uri })).title, /busy/);
    await call('task/cancel', {});
    let task;
    await waitFor(async () => { ({ task } = await call('state')); return task.status !== 'running'; }, 'it to stop', 10000);
    assert.equal(task.status, 'cancelled');
    await call('compare', { ...pair, mode: 'quick' });
    await waitFor(async () => { ({ task } = await call('state')); return task.status !== 'running'; }, 'the quick one', 10000);
    assert.equal(task.report.ok, true);
    assert.equal(task.report.results[0].compared, 1000);
    assert.match((await call('compare', { left: pair.left })).title, /Connect this server/);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});
