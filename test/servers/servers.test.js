import assert from 'node:assert/strict';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { createApp } from '../../src/app.js';
import { Connections } from '../../src/servers/connections.js';
import { Servers } from '../../src/servers/servers.js';
import { recheck } from '../../src/shared/connection.js';
import { inventory } from '../../src/shared/inventory.js';
import { startMongod, tempDir, waitFor } from '../helpers/harness.js';

let one; let two; let locked;
before(async () => { [one, two, locked] = await Promise.all([startMongod(), startMongod(), startMongod({ args: ['--auth'] })]); });
after(async () => { await Promise.all([one, two, locked].map((s) => s?.stop())); });

/** Counts how often a connection is made, and can cut every one of them. */
async function door(server) {
  const open = new Set();
  const d = { up: true };
  const proxy = net.createServer((c) => {
    if (!d.up) return c.destroy();
    const u = net.connect(server.port, '127.0.0.1');
    for (const s of [c, u]) { s.on('error', () => {}); s.on('close', () => { c.destroy(); u.destroy(); open.delete(c); }); }
    open.add(c); c.pipe(u); u.pipe(c);
    return undefined;
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  return Object.assign(d, { uri: `mongodb://127.0.0.1:${proxy.address().port}/?directConnection=true`, cut: () => { for (const c of open) c.destroy(); }, open, close: () => { d.cut(); proxy.close(); } });
}
async function app(dir = tempDir()) {
  const { server, shutdown } = createApp({ dataDir: dir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const roles = async (id) => (await call('connections')).find((c) => c.id === id)?.open;
  return { call, roles, stop: async () => { await shutdown(); server.closeAllConnections(); server.close(); } };
}

test('a saved server stays connected when another takes its place, until it is disconnected', async () => {
  const [a, b] = await Promise.all([door(one), door(two)]);
  const { call, roles, stop } = await app();
  try {
    const first = await call('connect', { side: 'source', uri: a.uri, save: 'One' });
    const second = await call('connect', { side: 'source', uri: b.uri, save: 'Two' });
    assert.deepEqual([await roles(first.saved), await roles(second.saved)], [['source'], ['source']]);
    const back = await call('connect', { side: 'source', saved: first.saved });
    assert.equal(back.id, first.id, 'the same connection, not a new one');
    assert.equal((await call('state')).unlocked.source, false);
    const other = await call('connect', { side: 'target', saved: first.saved });
    assert.notEqual(other.id, first.id, 'a target has its own safety settings');
    await call('disconnect', { side: 'target', stay: true });
    assert.equal((await call('state')).target, null);
    assert.equal((await call('connect', { side: 'target', saved: first.saved })).id, other.id, 'making room is not disconnecting');
    await call('disconnect', { side: 'target' });
    assert.deepEqual(await roles(first.saved), ['source'], 'the other side still uses it');
    await call('disconnect', { side: 'source' });
    assert.deepEqual(await roles(first.saved), []);
    await waitFor(() => a.open.size === 0, 'the first server to be let go', 5000);
    assert.ok(b.open.size > 0);
    await call('connections/close', { id: second.saved });
    assert.deepEqual(await roles(second.saved), []);
    await waitFor(() => b.open.size === 0, 'the second server to be let go', 5000);

    // A server without a name still closes when another takes its place, and so does one that's removed.
    await call('connect', { side: 'source', uri: a.uri.replace('/?', '/?maxPoolSize=9&') });
    await call('connect', { side: 'source', saved: second.saved });
    await waitFor(() => a.open.size === 0, 'the nameless one to be let go', 5000);
    await call('disconnect', { side: 'source' });
    await call('connect', { side: 'source', saved: second.saved });
    await call('connect', { side: 'source', saved: first.saved });
    await call('connections/remove', { id: second.saved });
    await waitFor(() => b.open.size === 0, 'the removed one to be let go', 5000);
  } finally { await stop(); }
  await waitFor(() => a.open.size === 0, 'everything to close with the app', 5000);
  a.close(); b.close();
});

test('swapping back uses the connections that are still open', async () => {
  const { call, stop } = await app();
  try {
    const s = await call('connect', { side: 'source', uri: one.uri, save: 'One' });
    const t = await call('connect', { side: 'target', uri: two.uri, save: 'Two' });
    await call('swap', {});
    const back = await call('swap', {});
    assert.deepEqual([back.source.id, back.target.id], [s.id, t.id]);
  } finally { await stop(); }
});

test('a dropped network heals by itself, and a server that is gone is connected again', async () => {
  const d = await door(one);
  const connections = new Connections(tempDir());
  const id = connections.add('One', d.uri);
  const servers = new Servers(connections);
  try {
    const [link, same] = await Promise.all([servers.use(id), servers.use(id)]);
    assert.equal(link, same, 'two at once share one');
    d.cut();
    assert.ok(await inventory(link.client));
    assert.equal(await servers.ready(id, 'source'), link);
    d.up = false; d.cut();
    assert.equal(await servers.ready(id, 'source'), null, 'it is not offered when nobody answers');
    await assert.rejects(servers.use(id), /Nothing is listening|Couldn't connect/, 'and the reason is in plain words');
    d.up = true;
    assert.notEqual(await servers.use(id), link);
    for (let i = 0; i < 3; i++) await servers.release(link);
  } finally { await servers.close(); d.close(); }
});

test('disconnecting lets work in the background finish, and isn\'t undone by it', async () => {
  const d = await door(one);
  const connections = new Connections(tempDir());
  const id = connections.add('One', d.uri);
  const servers = new Servers(connections);
  try {
    const busy = await servers.use(id);
    await servers.part(id);
    assert.ok(await inventory(busy.client), 'the backup that was running goes on');
    await servers.release(busy);
    await waitFor(() => d.open.size === 0, 'it to close', 5000);
    const later = await servers.use(id);
    assert.deepEqual(servers.of(id), [], 'the next one doesn\'t stay');
    await servers.release(later);
    await waitFor(() => d.open.size === 0, 'that one to close', 5000);
    const mine = await servers.open(d.uri, { role: 'source', saved: id });
    servers.keep(mine);
    assert.deepEqual(servers.of(id), [mine], 'opened by hand, it stays again');
  } finally { await servers.close(); d.close(); }
});

test('a password that was changed on the server asks for a new login', async () => {
  const admin = locked.client.db('admin');
  await admin.command({ createUser: 'boss', pwd: 'old-pw', roles: ['root'] });
  const { call, roles, stop } = await app();
  try {
    const link = await call('connect', { side: 'source', uri: `mongodb://boss:old-pw@${locked.addr}/`, save: 'Locked' });
    const boss = new (locked.client.constructor)(`mongodb://boss:old-pw@${locked.addr}/`);
    await boss.db('admin').command({ updateUser: 'boss', pwd: 'new-pw' });
    await boss.close();
    // Several questions at once need more connections, and the server refuses those.
    await waitFor(async () => { await Promise.all(Array.from({ length: 8 }, () => call('inventory', {}))); return (await roles(link.saved)).length === 0; }, 'the refusal', 10000);
    assert.match((await call('connect', { side: 'source', saved: link.saved })).title, /Wrong username or password/);
    const again = await call('connect', { side: 'source', saved: link.saved, password: 'new-pw' });
    assert.notEqual(again.id, link.id);
    assert.deepEqual(await roles(link.saved), ['source']);
  } finally { await stop(); }
});

test('MongoDB 4.4.0, which only knows the older question, is recognised as still open', async () => {
  const command = async (c) => { if (c.hello) throw Object.assign(new Error('no such command'), { code: 59 }); return { ismaster: true }; };
  const link = { client: { db: () => ({ command }) }, info: { type: 'replicaset', writable: false } };
  await recheck(link);
  assert.equal(link.info.writable, true);
});
