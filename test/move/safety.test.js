import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examine } from '../../src/move/check.js';
import { connect } from '../../src/shared/connection.js';
import { inventory } from '../../src/shared/inventory.js';
import { Job } from '../../src/move/job.js';
import { dst, finished, link, make, open, rs, solo, store } from '../helpers/setup.js';

test('existing target data is only replaced when confirmed by name', async () => {
  await solo.client.db('x').collection('a').insertOne({ _id: 'new' });
  await solo.client.db('x').collection('b').insertOne({ _id: 'new' });
  await dst.client.db('x').collection('a').insertOne({ _id: 'old' });
  await assert.rejects(make(solo), /already exist/);
  await assert.rejects(make(solo, { clash: 'replace' }), /confirmation/);
  const skip = (await make(solo, { clash: 'skip' })).start();
  await finished(skip);
  assert.ok(await dst.client.db('x').collection('a').findOne({ _id: 'old' }));
  await dst.client.db('x').collection('b').drop();
  const rep = (await make(solo, { clash: 'replace', confirmReplace: ['x.a'] })).start();
  await finished(rep);
  assert.deepEqual(await dst.client.db('x').collection('a').find().toArray(), [{ _id: 'new' }]);
});

test('the same server on both sides is refused', async () => {
  await rs.client.db('s').collection('c').insertOne({ a: 1 });
  const source = await link(rs, 'source');
  const target = await connect(`mongodb://localhost:${rs.port}/?directConnection=true`, { role: 'target' }); open.push(target);
  await assert.rejects(Job.create({ store, source, target, items: await inventory(source.client), clash: 'replace', confirmReplace: ['s.c'] }), /same server/);
  assert.equal(await rs.client.db('s').collection('c').countDocuments(), 1);
});

test('live sync is refused for a standalone source, with a reason', async () => {
  await solo.client.db('s').collection('c').insertOne({ a: 1 });
  const source = await link(solo, 'source');
  const { checks } = await examine({ source, target: await link(dst, 'target'), items: await inventory(source.client), live: true });
  assert.ok(checks.some((c) => c.level === 'block' && /rs.initiate/.test(c.fix)));
});
