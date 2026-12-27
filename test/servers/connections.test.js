import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { startMongod, tempDir } from '../helpers/harness.js';

/** Stands in for the operating system's password store. */
const memoryKeeper = () => ({ keys: new Map(), async put(id, key) { if (this.broken) throw new Error('locked'); this.keys.set(id, key); return 'memory'; }, async get(id) { if (this.broken || !this.keys.has(id)) throw new Error('locked'); return this.keys.get(id); } });
const everything = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');
async function open(dataDir, keeper) {
  const { server, shutdown } = createApp({ dataDir, keeper });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    call: async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json(),
    stop: async () => { await shutdown(); server.closeAllConnections(); server.close(); },
  };
}

test('connections are saved under a name, and the password only reaches the disk when asked', async () => {
  const db = await startMongod({ args: ['--auth'] });
  const dataDir = tempDir();
  const password = 'p@ss/w0rd:%é';
  const uri = `mongodb://boss:${encodeURIComponent(password)}@${db.addr}/?authSource=admin`;
  let app = await open(dataDir);
  try {
    await db.client.db('admin').command({ createUser: 'boss', pwd: password, roles: ['root'] });
    const info = await app.call('connect', { side: 'source', uri, save: '  Shop   live ' });
    assert.equal(info.label, 'Shop live', JSON.stringify(info));
    assert.equal(info.address, db.addr);
    const [saved] = await app.call('connections');
    assert.deepEqual({ ...saved, id: 0 }, { id: 0, name: 'Shop live', group: '', address: db.addr, user: 'boss', atlas: false, needsPassword: false, hasPassword: true, remembered: false, open: ['source'] });

    assert.equal((await app.call('connect', { side: 'target', saved: saved.id })).label, 'Shop live', 'the password is remembered while the app is open');
    const { source } = await app.call('swap', {});
    assert.equal(source.label, 'Shop live');
    assert.equal(source.id, info.id, 'the same server on both sides, and it was still open as a source');
    await app.call('connections/rename', { id: saved.id, name: 'Shop' });
    assert.equal((await app.call('state')).source.label, 'Shop');
    await app.stop();
    app = await open(dataDir);

    assert.equal((await app.call('connections'))[0].needsPassword, true, 'and forgotten when it closes');
    assert.match((await app.call('connect', { side: 'source', saved: saved.id })).title, /needs its password/);
    const wrong = await app.call('connect', { side: 'source', saved: saved.id, password: 'nope-secret' });
    assert.match(wrong.title, /Wrong username or password/);
    assert.doesNotMatch(JSON.stringify(wrong), /nope-secret/);
    assert.equal((await app.call('connections'))[0].needsPassword, true, 'a wrong password isn\'t kept');
    assert.equal((await app.call('connect', { side: 'source', saved: saved.id, password })).label, 'Shop');

    await app.call('connect', { side: 'target', uri });
    await app.call('connections/save', { side: 'target', name: 'Same server' });
    assert.deepEqual((await app.call('connections')).map((c) => c.name), ['Same server'], 'one address is one entry');
    const files = everything(dataDir);
    for (const form of [password, encodeURIComponent(password), 'nope-secret']) assert.ok(!files.includes(form));

    await app.call('connections/remove', { id: saved.id });
    assert.deepEqual(await app.call('connections'), []);
    const after = (await app.call('state')).source;
    assert.deepEqual([after.label, after.saved], [db.addr, null], 'removing it doesn\'t disconnect');
    assert.match((await app.call('connect', { side: 'source', saved: saved.id })).title, /doesn't exist/);
  } finally { await app.stop(); await db.stop(); }
});

test('a remembered password works after a restart, and is never readable on disk', async () => {
  const db = await startMongod({ args: ['--auth'] });
  const dataDir = tempDir();
  const password = 'p@ss/w0rd:%é';
  const keeper = memoryKeeper();
  let app = await open(dataDir, keeper);
  try {
    await db.client.db('admin').command({ createUser: 'boss', pwd: password, roles: ['root'] });
    const uri = `mongodb://boss:${encodeURIComponent(password)}@${db.addr}/?authSource=admin`;
    const first = await app.call('connect', { side: 'source', uri, save: 'Shop', remember: true });
    assert.deepEqual([first.problem, first.login], [null, true], JSON.stringify(first));
    const { saved } = first;
    await app.stop();
    app = await open(dataDir, keeper);
    const [entry] = await app.call('connections');
    assert.deepEqual([entry.needsPassword, entry.remembered], [false, true]);
    assert.equal((await app.call('connect', { side: 'source', saved })).label, 'Shop');
    assert.match((await app.call('connect', { side: 'target', saved, password: 'nope-secret', remember: true })).title, /Wrong username or password/);
    const files = everything(dataDir);
    for (const form of [password, encodeURIComponent(password), 'nope-secret', Buffer.from(password).toString('base64')]) assert.ok(!files.includes(form));
    await app.stop();
    app = await open(dataDir, keeper);
    assert.equal((await app.call('connect', { side: 'source', saved })).label, 'Shop', 'a wrong password doesn\'t replace the right one');

    await app.call('connections/rename', { id: saved, name: 'Shop', remember: false });
    await app.stop();
    app = await open(dataDir, keeper);
    assert.equal((await app.call('connections'))[0].needsPassword, true, 'forgotten on request');
    keeper.broken = true;
    const kept = await app.call('connect', { side: 'source', saved, password, remember: true });
    assert.equal(kept.label, 'Shop', 'still connects when the password store fails');
    assert.match(kept.problem.title, /couldn't be remembered/);
  } finally { await app.stop(); await db.stop(); }
});

test('names and addresses are checked, and a damaged list is set aside', async () => {
  const dataDir = tempDir();
  fs.writeFileSync(path.join(dataDir, 'connections.json'), '{oops');
  const app = await open(dataDir);
  try {
    assert.deepEqual(await app.call('connections'), []);
    assert.ok(fs.existsSync(path.join(dataDir, 'connections.json.damaged')));
    assert.match((await app.call('connect', { side: 'source', uri: 'mongodb://127.0.0.1:1/', save: 'x'.repeat(61) })).title, /too long/);
    assert.match((await app.call('connect', { side: 'source', uri: 'mongodb://127.0.0.1:1/?tlsCertificateKeyFilePassword=abc', save: 'x' })).title, /can't be saved/);
    assert.match((await app.call('connections/save', { side: 'source', name: 'x' })).title, /Connect this server/);
    assert.match((await app.call('connections/rename', { id: 'none', name: 'x' })).title, /doesn't exist/);
  } finally { await app.stop(); }
});

test('connections can be put in groups, and a group can be renamed', async () => {
  const dataDir = tempDir();
  const entry = (id, group) => ({ id, name: id, address: `mongodb://${id}.example/`, asks: false, usedAt: 1, group });
  fs.writeFileSync(path.join(dataDir, 'connections.json'), JSON.stringify([entry('a'), entry('b'), entry('c', 'Client A')]));
  const app = await open(dataDir);
  const groups = async () => Object.fromEntries((await app.call('connections')).map((c) => [c.id, c.group]));
  try {
    assert.deepEqual(await groups(), { a: '', b: '', c: 'Client A' }, 'ones from before have no group');
    await app.call('connections/rename', { id: 'a', name: 'a', group: '  client   a ' });
    assert.equal((await groups()).a, 'Client A', 'capitals and spaces don\'t make another group');
    await app.call('connections/rename', { id: 'a', name: 'Renamed' });
    assert.equal((await groups()).a, 'Client A', 'only a new name leaves it in its group');
    await app.call('connections/rename', { id: 'b', name: 'b', group: 'Test' });

    await app.call('connections/group', { from: 'Client A', to: 'client a' });
    assert.deepEqual(await groups(), { a: 'client a', b: 'Test', c: 'client a' }, 'its capitals can be changed');
    await app.call('connections/group', { from: 'Test', to: 'CLIENT A' });
    assert.deepEqual(await groups(), { a: 'client a', b: 'client a', c: 'client a' }, 'two groups become one');
    await app.call('connections/rename', { id: 'b', name: 'b', group: ' ' });
    assert.deepEqual(await groups(), { a: 'client a', b: '', c: 'client a' });

    assert.match((await app.call('connections/group', { from: 'client a', to: ' ' })).title, /name first/);
    assert.match((await app.call('connections/group', { from: '', to: 'x' })).title, /doesn't exist/, 'the ones without a group aren\'t one');
    assert.match((await app.call('connections/group', { from: 'client a', to: 'x'.repeat(41) })).title, /too long/);
    assert.match((await app.call('connections/rename', { id: 'a', name: 'a', group: 'x'.repeat(41) })).title, /too long/);
    assert.deepEqual(await groups(), { a: 'client a', b: '', c: 'client a' });
  } finally { await app.stop(); }
});
