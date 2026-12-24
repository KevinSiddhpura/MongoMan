import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Job } from '../../src/move/job.js';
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
