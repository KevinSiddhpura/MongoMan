import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { reportCsv, reportHtml, reportJson } from '../../src/move/report.js';
import { tempDir, waitFor } from '../helpers/harness.js';
import { dst, finished, make, problems, rs, solo, syncing, verified } from '../helpers/setup.js';

test('a collection added to the source during live sync keeps Verify from saying that both sides match', async () => {
  const shop = rs.client.db('shop');
  await shop.collection('users').insertOne({ a: 1 });
  const job = (await make(rs, { live: true })).start();
  await syncing(job);
  await shop.collection('carts').insertOne({ b: 1 });
  job.finish(); await finished(job);
  const report = await verified(job);
  assert.deepEqual(report.notCopied, ['shop.carts']);
  assert.deepEqual(problems(report), [], 'what was part of the move is fine');
  assert.equal(report.ok, false);
  assert.match(reportHtml(job.state), /not copied: shop\.carts/);
  assert.doesNotMatch(reportHtml(job.state), /Every document, index and setting matches/);
  assert.match(reportCsv(job.state), /shop\.carts,,,,Not copied/);
  assert.deepEqual(JSON.parse(reportJson(job.state)).verification, { mode: 'full', ok: false, notCopied: ['shop.carts'] });
});

test('collections that were left out on purpose, or skipped, still let both sides match', async () => {
  for (const name of ['users', 'logs', 'old']) await solo.client.db('shop').collection(name).insertOne({ a: 1 });
  await solo.client.db('other').collection('c').insertOne({ a: 1 });
  await dst.client.db('shop').collection('old').insertOne({ mine: true });
  const job = (await make(solo, { clash: 'skip', only: (c) => ['shop.users', 'shop.old'].includes(`${c.db}.${c.name}`) })).start();
  await finished(job);
  await solo.client.db('other').collection('later').insertOne({ a: 1 }); // Not a database of this move.
  await solo.client.db('unrelated').collection('c').insertOne({ a: 1 });
  const report = await verified(job);
  assert.deepEqual([report.ok, report.notCopied, report.leftOut, report.skipped], [true, [], ['shop.logs'], ['shop.old']]);
});

test('a new database counts when the move had every database', async () => {
  await solo.client.db('shop').collection('users').insertOne({ a: 1 });
  const job = (await make(solo)).start();
  await finished(job);
  await solo.client.db('blog').collection('posts').insertOne({ a: 1 });
  const report = await verified(job);
  assert.deepEqual([report.ok, report.notCopied], [false, ['blog.posts']]);
});

test('new collections and indexes are known before the move is finished', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  try {
    const shop = rs.client.db('shop');
    for (const name of ['users', 'logs', 'late']) await shop.collection(name).insertOne({ a: 1 });
    await call('connect', { side: 'source', uri: rs.uri });
    await call('connect', { side: 'target', uri: dst.uri });
    assert.match((await call('finish/check', {})).title, /isn't running/);
    // The list was read before "late" was made, so nobody chose to leave that one out.
    await call('start', { items: ['shop.users'], seen: ['shop.users', 'shop.logs'], live: true, clash: 'skip', rename: { shop: 'shop2' } });
    await waitFor(async () => (await call('state')).job.status === 'syncing', 'sync', 20000);
    assert.deepEqual(await call('finish/check', {}), { collections: ['shop.late'], indexes: [] });
    await shop.collection('carts').insertOne({ b: 1 });
    await shop.collection('users').createIndex({ a: 1 });
    const { collections, indexes } = await call('finish/check', {});
    assert.deepEqual(collections.sort(), ['shop.carts', 'shop.late']);
    assert.deepEqual(indexes, [{ ns: 'shop.users', names: ['a_1'] }]);
    await dst.client.db('shop2').collection('users').createIndex({ a: 1 });
    assert.deepEqual((await call('finish/check', {})).indexes, [], 'made by hand on the target');
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});
