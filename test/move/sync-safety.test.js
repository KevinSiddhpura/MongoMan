import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient } from 'mongodb';
import { inventory } from '../../src/shared/inventory.js';
import { Job } from '../../src/move/job.js';
import { Sync } from '../../src/move/sync.js';
import { dst, finished, link, make, open, rs, store, syncing, verified } from '../helpers/setup.js';

test('dropping the source collection during live sync stops the job and leaves the target alone', async () => {
  await rs.client.db('d').collection('c').insertMany([{ a: 1 }, { a: 2 }]);
  const job = (await make(rs, { live: true })).start();
  await syncing(job);
  await rs.client.db('d').collection('c').drop();
  await finished(job, 'failed');
  assert.match(job.state.error.title, /dropped or renamed/);
  assert.equal(await dst.client.db('d').collection('c').countDocuments(), 2);
});

test('dropping one of several databases during live sync stops the job', async () => {
  for (const db of ['one', 'two']) await rs.client.db(db).collection('c').insertOne({ a: 1 });
  const job = (await make(rs, { live: true })).start();
  await syncing(job);
  await rs.client.db('two').dropDatabase();
  await finished(job, 'failed');
  assert.match(job.state.error.title, /two.* was dropped or renamed/);
  assert.equal(await dst.client.db('two').collection('c').countDocuments(), 1);
});

test('changes are filtered by plain database names, the only kind a free Atlas cluster accepts', async () => {
  for (const db of ['one', 'two']) await rs.client.db(db).collection('c').insertOne({ a: 1 });
  const { stages } = new Sync(await make(rs, { live: true })).pipeline();
  const names = stages[0].$match.$or.flatMap((f) => [f['ns.db'], f['to.db']]).filter((n) => n !== undefined);
  assert.deepEqual([...new Set(names)].sort(), ['one', 'two']);
});

test('live sync works when replies leave out the time, as on a free Atlas cluster', async () => {
  await rs.client.db('d').createCollection('a'); // Empty, and the first one, so it's the one that's asked for the time.
  const c = rs.client.db('d').collection('c');
  await c.insertMany([{ _id: 1 }, { _id: 2 }]);
  const job = await make(rs, { live: true });
  const { client } = job.source;
  const db = client.db.bind(client);
  let asked = 0;
  client.db = (name, ...rest) => {
    const made = db(name, ...rest);
    const command = made.command.bind(made);
    made.command = async (what, ...more) => {
      const { operationTime, $clusterTime, ...reply } = await command(what, ...more);
      if (what.ping) asked++;
      return reply;
    };
    return made;
  };
  job.start();
  await syncing(job);
  await c.insertOne({ _id: 3 });
  await c.updateOne({ _id: 1 }, { $set: { a: 1 } });
  await c.deleteOne({ _id: 2 });
  job.finish(); await finished(job);
  assert.ok(asked);
  assert.ok((await verified(job)).ok);
  assert.deepEqual(await dst.client.db('d').collection('c').find().sort({ _id: 1 }).toArray(), [{ _id: 1, a: 1 }, { _id: 3 }]);
});

test('nothing but reads is ever sent to the source', async () => {
  await rs.client.db('ro').collection('c').insertMany([{ a: 1 }, { a: 2 }]);
  const target = await link(dst, 'target');
  const { info, uri } = await link(rs, 'source');
  const client = new MongoClient(uri, { monitorCommands: true, readConcern: { level: 'majority' } });
  const seen = new Set();
  client.on('commandStarted', (e) => seen.add(e.commandName));
  const source = { client, info, uri }; open.push(source);
  const job = (await Job.create({ store, source, target, items: await inventory(client), live: true, clash: 'ask' })).start();
  await syncing(job);
  job.finish(); await finished(job); await verified(job);
  const allowed = new Set(['hello', 'ping', 'find', 'getMore', 'killCursors', 'endSessions', 'aggregate', 'listDatabases', 'listCollections', 'listIndexes', 'count', 'connectionStatus', 'buildInfo']);
  assert.deepEqual([...seen].filter((n) => !allowed.has(n)), []);
});
