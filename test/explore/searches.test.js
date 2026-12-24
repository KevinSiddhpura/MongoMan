import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { Searches } from '../../src/explore/searches.js';
import { startMongod, tempDir } from '../helpers/harness.js';

const where = { owner: 'c1', db: 'shop', name: 'orders' };
const find = (field, value = '1') => ({ kind: 'find', query: { mode: 'form', rules: [{ key: 0.5, field, op: 'is', value }], any: 'all', sort: '', down: 'up', limit: '50', skip: 100 } });

test('recent searches are the newest first, without repeats or empty ones, up to 15', () => {
  const s = new Searches(tempDir());
  let now = 0;
  const real = Date.now;
  Date.now = () => ++now;
  try {
    for (let i = 0; i < 20; i++) s.used(where, find(`f${i}`));
    s.used(where, find('f10'));
    s.used(where, find('  '));
    s.used(where, { kind: 'find', query: { mode: 'code', filter: ' ' } });
    s.used({ ...where, name: 'other' }, find('elsewhere'));
    const { recent } = s.view(where);
    assert.equal(recent.length, 15);
    assert.deepEqual(recent.slice(0, 3).map((r) => r.query.rules[0].field), ['f10', 'f19', 'f18']);
    assert.deepEqual(Object.keys(recent[0].query).sort(), ['any', 'down', 'mode', 'rules', 'sort'], 'the page you were on is not part of it');
    s.used(where, { kind: 'steps', query: { steps: [{ op: '$count', body: '"n"' }] } });
    s.clear(where, 'find');
    assert.deepEqual(s.view(where).recent.map((r) => r.kind), ['steps']);
    assert.equal(s.view({ ...where, name: 'other' }).recent.length, 1);
  } finally { Date.now = real; }
});

test('a saved search keeps its name, is only replaced on purpose, and survives a restart', () => {
  const dir = tempDir();
  const s = new Searches(dir);
  s.save(where, { title: ' Big   orders ', ...find('total', '100') });
  assert.throws(() => s.save(where, { title: 'big orders', ...find('total', '5') }), { title: /already/ });
  s.save(where, { title: 'Big orders', replace: true, ...find('total', '200') });
  s.save(where, { title: 'Open', ...find('status', 'open') });
  s.clear(where, 'find');
  const [big, open] = new Searches(dir).view(where).saved;
  assert.deepEqual([big.title, big.query.rules[0].value, open.title], ['Big orders', '200', 'Open']);
  assert.throws(() => s.rename(where, open.id, 'BIG ORDERS'), { title: /already/ });
  s.rename(where, big.id, 'BIG orders');
  assert.equal(s.view(where).saved[0].title, 'BIG orders');
  assert.throws(() => s.save(where, { title: '', ...find('a') }), { title: /name/ });
  assert.throws(() => s.save(where, { title: 'x'.repeat(61), ...find('a') }), { title: /too long/ });
  assert.throws(() => s.save(where, { title: 'Nothing', ...find('') }), { title: /nothing to save/ });
  s.remove(big.id);
  assert.deepEqual(s.view(where).saved.map((x) => x.title), ['Open']);
  fs.writeFileSync(path.join(dir, 'searches.json'), '{oops');
  assert.deepEqual(new Searches(dir).view(where), { saved: [], recent: [] });
  assert.ok(fs.existsSync(path.join(dir, 'searches.json.damaged')));
});

test('searches follow a connection when it gets a name, and go when it is removed', async () => {
  const db = await startMongod();
  const dataDir = tempDir();
  const { server, shutdown } = createApp({ dataDir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const at = { side: 'source', db: 'shop', name: 'orders' };
  try {
    assert.match((await call('searches/list', at)).title, /Connect/);
    await call('connect', { side: 'source', uri: db.uri });
    await call('searches/save', { ...at, title: 'Mine', ...find('email', 'someone@example.com') });
    const { saved } = await call('connections/save', { side: 'source', name: 'Shop' });
    assert.equal((await call('searches/list', at)).saved[0].title, 'Mine');
    await call('connections/remove', { id: saved });
    assert.deepEqual(await call('searches/list', at), { saved: [], recent: [] });
    assert.doesNotMatch(fs.readFileSync(path.join(dataDir, 'searches.json'), 'utf8'), /someone/);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); await db.stop(); }
});
