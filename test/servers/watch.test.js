import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { connect } from '../../src/shared/connection.js';
import { Connections } from '../../src/servers/connections.js';
import { Watch } from '../../src/servers/watch.js';
import { startMongod, tempDir, waitFor } from '../helpers/harness.js';

const by = (list) => Object.fromEntries(list.map((c) => [c.name, c]));
const clients = async (db) => (await db.client.db('admin').aggregate([{ $currentOp: { allUsers: true, idleConnections: true } }]).toArray()).filter((o) => o.appName === 'mongoman').length;

test('every saved server is read by itself, and one that is down holds up nobody', async () => {
  const [one, locked] = await Promise.all([startMongod(), startMongod({ args: ['--auth'] })]);
  const dir = tempDir();
  const said = [];
  const { server, shutdown } = createApp({ dataDir: dir, log: (m) => said.push(m) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const look = async () => by(await call('health', {}));
  try {
    await locked.client.db('admin').command({ createUser: 'boss', pwd: 'right-pw', roles: ['root'] });
    const seed = new Connections(dir);
    seed.add('One', `mongodb://${one.addr}/`);
    seed.add('Down', 'mongodb://127.0.0.1:1/');
    seed.add('Locked', `mongodb://boss:right-pw@${locked.addr}/`);

    const start = Date.now();
    const first = await look();
    assert.ok(Date.now() - start < 1000, 'asking never waits for a server');
    assert.deepEqual([first.One.state, first.Down.state, first.Locked.state], ['connecting', 'connecting', 'password']);
    let now;
    await waitFor(async () => { now = await look(); return now.One.state === 'ok'; }, 'the first server', 20000);
    assert.ok(now.One.view.memory.max > 0);
    await waitFor(async () => { now = await look(); return now.Down.state === 'failed'; }, 'the server that is down', 20000);
    assert.ok(now.Down.error.title && now.Down.error.fix);
    const { source, target } = await call('state');
    assert.deepEqual([source, target], [null, null], 'the servers you work with are left as they were');

    const wrong = await call('health/open', { id: now.Locked.id, password: 'wrong-pw' });
    assert.match(wrong.title, /Wrong username or password/);
    assert.equal((await look()).Locked.state, 'password');
    assert.deepEqual(await call('health/open', { id: now.Locked.id, password: 'right-pw' }), { problem: null });
    await waitFor(async () => { now = await look(); return now.Locked.state === 'ok'; }, 'the locked server', 20000);
    for (const pw of ['wrong-pw', 'right-pw']) assert.ok(!JSON.stringify([now, wrong, said]).includes(pw), 'passwords are never sent back or logged');

    // One that's open for other work is shown too, saved or not, and only once.
    await call('connect', { side: 'source', saved: now.One.id });
    assert.equal(Object.keys(await look()).length, 3);
    await call('connections/remove', { id: now.One.id });
    const left = await call('health', {});
    assert.equal(left.filter((c) => c.unsaved).length, 1);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
  await waitFor(async () => (await clients(one)) === 0, 'connections to close', 20000);
  await Promise.all([one.stop(), locked.stop()]);
});

test('a wrong password is tried once, and connections close when nobody is looking', async () => {
  const db = await startMongod({ args: ['--auth'] });
  let admin, watch;
  try {
    await db.client.db('admin').command({ createUser: 'boss', pwd: 'pw', roles: ['root'] });
    admin = await connect(`mongodb://boss:pw@${db.addr}/`, { role: 'target' });
    const tries = async () => (await admin.client.db('admin').command({ serverStatus: 1 })).connections.totalCreated;
    const connections = new Connections(tempDir());
    const id = connections.add('Shop', `mongodb://boss:old@${db.addr}/`);
    watch = new Watch({ connections, links: {}, again: 0, fresh: 0, leave: 400 });
    await waitFor(() => watch.look()[0].state === 'failed', 'the refusal', 20000);
    await tries();
    const before = await tries();
    for (let i = 0; i < 10; i++) { watch.look(); await new Promise((r) => setTimeout(r, 30)); }
    assert.equal(await tries(), before, 'no second try by itself');

    await watch.retry(id, `mongodb://boss:pw@${db.addr}/`);
    await waitFor(() => watch.look()[0].state === 'ok', 'the figures', 20000);
    const own = async () => (await admin.client.db('admin').aggregate([{ $currentOp: { allUsers: true, idleConnections: true } }]).toArray()).filter((o) => o.appName === 'mongoman').length;
    const open = await own();
    await waitFor(async () => (await own()) < open, 'its connections to close', 20000);
  } finally { await watch?.close(); await admin?.client.close(); await db.stop(); }
});
