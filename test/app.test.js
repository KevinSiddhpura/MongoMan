import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { tempDir, waitFor } from './helpers/harness.js';
import { dst, rs, solo } from './helpers/setup.js';

test('the whole move works through the web server, with a renamed database', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const raw = (path, body, headers = {}) => fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1', ...headers } });
  const call = async (path, body) => { const r = await raw(`/api/${path}`, body); const d = await r.json(); return { ok: r.ok, ...(Array.isArray(d) ? { list: d } : d) }; };
  try {
    await solo.client.db('shop').collection('users').insertMany([{ a: 1 }, { a: 2 }]);
    await dst.client.db('shop').collection('users').insertOne({ mine: true });
    assert.equal((await call('connect', { side: 'source', uri: solo.uri })).type, 'standalone');
    assert.equal((await call('connect', { side: 'target', uri: dst.uri })).type, 'replicaSet');
    assert.deepEqual((await call('inventory', {})).list.map((c) => [c.name, c.count, c.indexes]), [['users', 2, 0]]);
    const body = { items: ['shop.users'], clash: 'replace', verifyAfter: 'full' };
    assert.equal((await call('plan', body)).plan[0].action, 'replace');
    assert.equal((await call('start', body)).ok, false, 'replace needs confirmation');
    for (const bad of ['has space', 'a.b', '', 'admin']) assert.ok((await call('plan', { ...body, rename: { shop: bad } })).checks.some((c) => c.level === 'block'), bad);
    assert.equal((await call('start', { ...body, rename: { shop: 'shop2' }, maxMBps: 5 })).ok, true);
    let state;
    await waitFor(async () => { state = await call('state'); return state.job.verify?.status === 'done' || state.job.status === 'failed'; }, 'verify', 20000);
    assert.equal(state.job.verify?.report.ok, true, JSON.stringify(state.job));
    assert.equal(await dst.client.db('shop2').collection('users').countDocuments(), 2);
    assert.equal(await dst.client.db('shop').collection('users').countDocuments({ mine: true }), 1, 'the original is untouched');
    const report = await (await raw(`/api/report?id=${state.job.id}`)).text();
    assert.match(report, /Every document, index and setting matches/);
    assert.match(await (await raw(`/api/report?id=${state.job.id}&format=csv`)).text(), /shop\.users,shop2\.users,2,2,Match/);
    assert.equal((await (await raw(`/api/report?id=${state.job.id}&format=json`)).json()).verification.ok, true);
    assert.equal((await call('jobs')).list[0].verified, true);

    assert.equal((await fetch(`${base}/api/state`)).status, 403, 'other websites are refused');
    const status = await new Promise((r) => http.get({ port: server.address().port, host: '127.0.0.1', path: '/', headers: { host: 'evil.example' } }, (res) => { res.resume(); r(res.statusCode); }));
    assert.equal(status, 403);
    assert.equal((await raw('/..%2fpackage.json')).status, 404);
    assert.equal((await raw('/')).status, 200);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});

test('backup, restore, export and swapping work through the web server', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const done = async () => { let t; await waitFor(async () => { t = (await call('state')).task; return t.status !== 'running'; }, 'the task', 15000); return t; };
  try {
    const folder = tempDir();
    await solo.client.db('shop').collection('users').insertMany([{ a: 1 }, { a: 2 }]);
    assert.match((await call('backup', { side: 'source', folder })).title, /Connect this server/);
    await call('connect', { side: 'source', uri: solo.uri });
    await call('connect', { side: 'target', uri: dst.uri });
    await call('backup', { side: 'source', db: 'shop', folder });
    const backup = await done();
    assert.equal(backup.status, 'done', JSON.stringify(backup));
    assert.deepEqual((await call('browse', { folder, files: true })).files.map((f) => f.path), [backup.file]);
    assert.match((await call('browse', { folder: 'nope' })).title, /full path/);
    assert.deepEqual(await call('backup/inspect', { file: backup.file }), { locked: false, items: [{ db: 'shop', name: 'users', type: 'collection' }] });
    await call('restore', { side: 'target', file: backup.file, rename: { shop: 'copy' } });
    assert.equal((await done()).status, 'done');
    assert.equal(await dst.client.db('copy').collection('users').countDocuments(), 2);
    await call('export', { side: 'target', items: ['copy.users'], format: 'csv', folder });
    const exported = await done();
    assert.equal(exported.status, 'done', JSON.stringify(exported));
    assert.equal(exported.items[0].done, 2);
    const swapped = await call('swap', {});
    assert.equal(swapped.source.type, 'replicaSet');
    assert.equal(swapped.target.type, 'standalone');
    assert.deepEqual((await call('inventory', { side: 'source' })).map((c) => c.db), ['copy']);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});

test('live sync follows a renamed database too', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  try {
    await rs.client.db('a').collection('c').insertOne({ _id: 1 });
    await call('connect', { side: 'source', uri: rs.uri });
    await call('connect', { side: 'target', uri: dst.uri });
    await call('start', { items: ['a.c'], live: true, clash: 'skip', rename: { a: 'b' }, verifyAfter: 'full' });
    await waitFor(async () => (await call('state')).job.status === 'syncing', 'sync', 20000);
    await rs.client.db('a').collection('c').insertOne({ _id: 2 });
    await waitFor(() => dst.client.db('b').collection('c').findOne({ _id: 2 }), 'the change', 10000);
    await call('finish', {});
    await waitFor(async () => (await call('state')).job.verify?.status === 'done', 'verify', 30000);
    assert.equal((await call('state')).job.verify.report.ok, true);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});

test('Explore: undo, rules and exporting a search work through the web server', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const at = { side: 'source', db: 'shop', name: 'users' };
  try {
    await solo.client.db('shop').collection('users').insertMany(Array.from({ length: 30 }, (_, _id) => ({ _id, a: _id % 2 })));
    await call('connect', { side: 'source', uri: solo.uri });
    const { docs: [doc] } = await call('explore/find', { ...at, rules: [{ field: '_id', op: 'is', value: '3' }] });
    const gone = { ...at, id: doc.id, version: doc.version };
    assert.match((await call('explore/remove', gone)).title, /turned off/);
    assert.match((await call('explore/undo', at)).title, /turned off/);
    await call('explore/unlock', { side: 'source', on: true });
    await call('explore/remove', gone);
    assert.deepEqual(await call('explore/undoable', at), { count: 1, last: 'delete' });
    assert.deepEqual(await call('explore/undo', at), { was: 'delete' });
    assert.equal(await solo.client.db('shop').collection('users').countDocuments(), 30);
    const was = await call('explore/rules', at);
    assert.match((await call('explore/rules/save', { ...at, ...was, text: '{ a: { $exists: true } }', was })).text, /exists/);
    const folder = tempDir();
    await call('explore/export', { ...at, rules: [{ field: 'a', op: 'is', value: '1' }], limit: '20', format: 'jsonl', folder });
    let task;
    await waitFor(async () => { ({ task } = await call('state')); return task.status !== 'running'; }, 'the export', 15000);
    assert.equal(task.status, 'done', JSON.stringify(task));
    assert.equal(task.kind, 'export');
    assert.match((await call('explore/export', { ...at, kind: 'steps', stages: [{ op: '$out', body: '"x"' }], format: 'csv', folder })).title, /write/);
    // A new connection starts with nothing to undo.
    await call('explore/remove', { ...gone, version: (await call('explore/find', { ...at, rules: [{ field: '_id', op: 'is', value: '3' }] })).docs[0].version });
    await call('connect', { side: 'source', uri: solo.uri });
    assert.equal((await call('explore/undoable', at)).count, 0);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});
