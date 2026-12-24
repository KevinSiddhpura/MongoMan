import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient } from 'mongodb';
import { inventory } from '../../src/shared/inventory.js';
import { Job } from '../../src/move/job.js';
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
