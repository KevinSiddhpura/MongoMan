import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Job } from '../../src/move/job.js';
import { Sync } from '../../src/move/sync.js';
import { packId } from '../../src/shared/bson.js';
import { dst, finished, link, make, problems, rs, store, syncing, verified } from '../helpers/setup.js';

test('live sync follows writes during the copy, a pause, unique swaps, and finishes cleanly', async () => {
  const c = rs.client.db('live').collection('c');
  await c.insertMany(Array.from({ length: 6000 }, (_, i) => ({ _id: i, u: `u${i}`, n: 0, pad: 'x'.repeat(300) })));
  await c.createIndex({ u: 1 }, { unique: true });
  let job = await make(rs, { live: true });
  let writing = true;
  let next = 6000;
  const writer = (async () => {
    while (writing) {
      const i = Math.floor(Math.random() * 6000);
      await c.updateOne({ _id: i }, { $inc: { n: 1 } });
      await c.deleteOne({ _id: Math.floor(Math.random() * 6000) });
      await c.insertOne({ _id: next, u: `u${next++}`, n: 0 });
      // Swap a unique value between two documents.
      const [a, b] = await c.aggregate([{ $sample: { size: 2 } }]).toArray();
      if (a && b && a._id !== b._id) {
        await c.updateOne({ _id: a._id }, { $set: { u: `tmp${next}` } });
        await c.updateOne({ _id: b._id }, { $set: { u: a.u } });
        await c.updateOne({ _id: a._id }, { $set: { u: b.u } });
      }
    }
  })();
  try {
  job.start();
  await syncing(job);
  await job.pause();
  await new Promise((r) => setTimeout(r, 500));
  job = Job.resume({ store, source: await link(rs, 'source'), target: await link(dst, 'target'), id: job.state.id }).start();
  await syncing(job);
  await new Promise((r) => setTimeout(r, 1500));
  } finally { writing = false; await writer; }
  await c.insertOne({ _id: 'last', u: 'last' });
  job.finish();
  await finished(job);
  assert.ok(job.state.changesSeen > 50, `saw ${job.state.changesSeen}`);
  assert.deepEqual(problems(await verified(job)), []);
  assert.ok(await dst.client.db('live').collection('c').findOne({ _id: 'last' }));
});

test('an index is built even if every look at a busy source ends halfway through a swap', async (t) => {
  const c = rs.client.db('swaps').collection('c');
  await c.insertMany(Array.from({ length: 50 }, (_, i) => ({ _id: i, u: `u${i}`, pair: { a: i, b: 'x' } })));
  await c.createIndex({ u: 1 }, { unique: true });
  await c.createIndex({ 'pair.a': 1, 'pair.b': -1 }, { unique: true });
  const job = await make(rs, { live: true, only: (i) => i.db === 'swaps' });
  const copy = dst.client.db('swaps').collection('c');
  const real = Sync.prototype.catchUp;
  let halfway = 0;
  t.mock.method(Sync.prototype, 'catchUp', async function catchUp(...options) {
    const done = await real.apply(this, options);
    if (job.state.status === 'indexing') {
      halfway++;
      await copy.updateOne({ _id: 1 }, { $set: { u: 'u2' } });
      await copy.updateOne({ _id: 3 }, { $set: { 'pair.a': 4 } });
      for (const id of [1, 3]) job.state.deferred.push([0, packId(id)]); // The rest of the swap is still to come.
    }
    return done;
  });
  job.start();
  await syncing(job);
  assert.ok(halfway > 0);
  job.finish();
  await finished(job);
  assert.deepEqual(problems(await verified(job)), []);
  assert.deepEqual((await copy.indexes()).filter((i) => i.unique).length, 2);
});
