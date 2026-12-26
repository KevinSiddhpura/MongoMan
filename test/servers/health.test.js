import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { MongoClient } from 'mongodb';
import { connect } from '../../src/shared/connection.js';
import { health, isWork, judge } from '../../src/servers/health.js';
import { freePort, startMongod, waitFor } from '../helpers/harness.js';

const GB = 1024 ** 3;
const status = (more = {}) => ({ host: 'a:1', pid: 1, uptimeMillis: 5000, connections: { current: 10, available: 90, active: 2 }, globalLock: { currentQueue: { total: 0 } },
  opLatencies: { reads: { ops: 100, latency: 100_000 }, writes: { ops: 0, latency: 0 }, commands: { ops: 10, latency: 10 } },
  wiredTiger: { cache: { 'maximum bytes configured': GB, 'bytes currently in the cache': GB / 2, 'tracked dirty bytes in the cache': 0 } }, ...more });
const read = (more = {}, rest = {}) => judge({ now: { value: status({ uptimeMillis: 10_000, ...more }) }, before: status(), seconds: 5, host: null, disk: { value: { used: 50, total: 100 } }, ops: { value: { mine: false, total: 0, ops: [] } }, sharded: false, ...rest });
const cache = (used, dirty = 0) => ({ wiredTiger: { cache: { 'maximum bytes configured': GB, 'bytes currently in the cache': GB * used, 'tracked dirty bytes in the cache': GB * dirty } } });

test('each figure is judged by its own limits', () => {
  assert.equal(read().level, 'good');
  assert.equal(read(cache(0.8)).memory.level, 'good', 'MongoDB fills its memory to 80% on purpose');
  assert.match(read(cache(0.8)).memory.text, /normal/);
  assert.equal(read(cache(0.96)).memory.level, 'warn');
  assert.equal(read(cache(0.5, 0.12)).memory.level, 'warn');
  assert.equal(read(cache(0.5, 0.2)).memory.level, 'bad');
  for (const [current, level] of [[79, 'good'], [80, 'warn'], [95, 'bad']]) assert.equal(read({ connections: { current, available: 100 - current } }).connections.level, level);
  for (const [used, level] of [[79, 'good'], [80, 'warn'], [90, 'bad']]) assert.equal(read({}, { disk: { value: { used, total: 100 } } }).disk.level, level);
  for (const [total, level] of [[9, 'good'], [10, 'warn'], [100, 'bad']]) assert.equal(read({ globalLock: { currentQueue: { total } } }).load.level, level);
  const all = read({}, { disk: { value: { used: 95, total: 100 } } });
  assert.equal(all.level, 'bad', 'the worst one decides');
  assert.ok(all.disk.fix);
});

test('how busy it is comes from two readings that belong together', () => {
  const later = { opLatencies: { reads: { ops: 200, latency: 40_100_000 }, writes: { ops: 50, latency: 100_000 }, commands: { ops: 10, latency: 10 } } };
  const { load } = read(later);
  assert.deepEqual([load.reads, load.writes, load.other, load.rate], [20, 10, 0, 30]);
  assert.deepEqual([load.readMs, load.writeMs], [400, 2]);
  assert.equal(load.level, 'warn', 'reads take 400 ms');
  for (const other of [{ host: 'b:1' }, { pid: 2 }, { uptimeMillis: 10 }]) assert.equal(read({ ...later, ...other }).load.missing, 'Still measuring', JSON.stringify(other));
  assert.equal(judge({ now: { value: status() }, before: null, seconds: 1, disk: { missing: 'permission' }, ops: { missing: 'permission' } }).load.missing, 'Still measuring');
});

test('what can\'t be seen is never called healthy', () => {
  const blind = judge({ now: { missing: 'permission' }, before: null, seconds: 1, disk: { missing: 'permission' }, ops: { missing: 'unsupported' } });
  assert.equal(blind.level, null);
  assert.equal(blind.unknown, 5);
  for (const k of ['memory', 'connections', 'load', 'disk', 'slow']) { assert.equal(blind[k].level, null); assert.ok(blind[k].missing && blind[k].fix, k); }
  const partly = read({}, { ops: { value: { mine: true, total: 0, ops: [] } } });
  assert.equal(partly.slow.level, null, 'seeing only your own work says nothing about the rest');
});

test('waiting on purpose is not slow work', () => {
  const op = (more) => isWork({ active: true, client: 'x', ns: 'a.b', microsecs_running: 5e6, command: { find: 'b' }, ...more });
  assert.ok(op());
  assert.ok(op({ client: undefined, msg: 'Index Build: scanning' }));
  for (const no of [{ active: false }, { microsecs_running: 5e5 }, { client: undefined }, { command: { hello: 1 } }, { cursor: { tailable: true, awaitData: true } }, { command: { aggregate: 'b', pipeline: [{ $changeStream: {} }] } }, { ns: 'local.oplog.rs' }]) assert.ok(!op(no), JSON.stringify(no));
});

test('a real server: figures, a slow search without its values, and a user who may see little', async () => {
  const db = await startMongod({ args: ['--auth'] });
  const open = [];
  const join = async (user) => { const c = await connect(`mongodb://${user}:pw@${db.addr}/`, { role: user === 'watch' ? 'source' : 'target' }); open.push(c); return c; };
  try {
    await db.client.db('admin').command({ createUser: 'root', pwd: 'pw', roles: ['root'] });
    const root = await join('root');
    await root.client.db('admin').command({ createUser: 'low', pwd: 'pw', roles: [{ role: 'read', db: 'shop' }] });
    await root.client.db('admin').command({ createUser: 'watch', pwd: 'pw', roles: ['clusterMonitor'] });
    await root.client.db('shop').collection('orders').insertMany([{ email: 'secret@example.com' }, { email: 'secret@example.com' }]);
    const names = async () => (await root.client.db('admin').command({ listDatabases: 1 })).databases.map((d) => d.name).sort();
    const before = await names();

    const work = root.client.db('shop').collection('orders').find({ $or: [{ email: 'secret@example.com' }, { 'address.zip': 7 }], $where: 'sleep(1500); return true' }).toArray();
    const watch = await join('watch');
    let view;
    await waitFor(async () => { view = await health(watch); return view.slow.total > 0; }, 'the slow search', 8000);
    assert.equal(view.memory.max, 0.25 * GB);
    assert.ok(view.disk.used > 0 && view.disk.max > view.disk.used);
    assert.ok(view.connections.open >= 2 && view.server.uptime >= 0 && view.server.cores > 0);
    const [op] = view.slow.ops;
    assert.deepEqual([op.kind, op.ns, op.fields, op.scan], ['Search', 'shop.orders', ['email', 'address.zip'], op.scan]);
    assert.ok(!JSON.stringify(view).includes('secret@example.com'), 'values stay on the server');
    await work;
    const [a, b] = await Promise.all([health(watch), health(watch)]);
    assert.equal(a, b, 'asking twice at once is one reading');
    assert.ok(a.load.rate >= 0 && !a.load.missing);

    const low = await health(await join('low'));
    for (const k of ['memory', 'connections', 'load']) assert.match(low[k].missing, /isn't allowed/, k);
    assert.ok(low.disk.max > 0, 'a database it may read still tells how full the disk is');
    assert.equal(low.slow.mine, true);
    assert.deepEqual(await names(), before, 'nothing was created');
  } finally { await Promise.all(open.map((c) => c.client.close())); await db.stop(); }
  await assert.rejects(health({ client: new MongoClient(db.uri, { serverSelectionTimeoutMS: 500 }), uri: db.uri, info: {} }), (e) => { assert.ok(e.title, String(e)); return true; });
});

test('a sharded cluster says what it can', async (t) => {
  const exe = process.env.MONGOS ?? (process.platform === 'win32' ? path.join('C:/Program Files/MongoDB/Server', '9.0', 'bin', 'mongos.exe') : 'mongos');
  if (spawnSync(exe, ['--version'], { windowsHide: true }).error) return t.skip('This needs mongos. Set MONGOS to its full path.');
  const [config, shard] = await Promise.all([startMongod({ replSet: 'cfg', args: ['--configsvr'] }), startMongod({ replSet: 'sh1', args: ['--shardsvr'] })]);
  let router, port, gone, admin, l;
  try {
    // Another test can take the port first, and then the router stops at once.
    for (let tries = 1; !admin; tries++) {
      port = await freePort();
      router = spawn(exe, ['--configdb', `cfg/${config.addr}`, '--port', String(port), '--bind_ip', '127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
      gone = new Promise((r) => router.once('exit', r));
      const client = new MongoClient(`mongodb://127.0.0.1:${port}/`, { serverSelectionTimeoutMS: 30000 });
      const stopped = await Promise.race([client.connect().then(() => null), gone.then((code) => ({ code }))]);
      if (!stopped) { admin = client; break; }
      await client.close();
      if (tries === 3) throw new Error(`mongos did not start: it stopped with code ${stopped.code}`);
    }
    await admin.db('admin').command({ addShard: `sh1/${shard.addr}` });
    await admin.db('shop').collection('orders').insertOne({ a: 1 });
    await admin.close();
    l = await connect(`mongodb://127.0.0.1:${port}/`, { role: 'source' });
    const view = await health(l);
    assert.match(view.memory.missing, /each shard/);
    assert.ok(view.connections.open > 0);
    assert.ok(view.disk.max > 0 && view.disk.shard, JSON.stringify(view.disk));
    assert.ok(view.slow.ops, JSON.stringify(view.slow));
  } finally {
    await l?.client.close();
    await admin?.close();
    if (router) { router.kill(); await gone; }
    await Promise.all([config.stop(), shard.stop()]);
  }
});
