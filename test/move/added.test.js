import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finished, make, problems, rs, syncing, verified } from '../helpers/setup.js';

test('a collection added to the source during live sync keeps Verify from saying that both sides match', async () => {
  const shop = rs.client.db('shop');
  await shop.collection('users').insertOne({ a: 1 });
  const job = (await make(rs, { live: true })).start();
  await syncing(job);
  await shop.collection('carts').insertOne({ b: 1 });
  job.finish(); await finished(job);
  const report = await verified(job);
  assert.deepEqual(report.notCopied, ['shop.carts']);
  assert.deepEqual(problems(report), [], 'what was part of the move is fine');
  assert.equal(report.ok, false);
});
