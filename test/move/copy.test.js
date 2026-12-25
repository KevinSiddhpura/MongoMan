import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Decimal128, Double, Int32, Long, ObjectId, Timestamp } from 'mongodb';
import { Job } from '../../src/move/job.js';
import { waitFor, since } from '../helpers/harness.js';
import { dst, finished, link, make, problems, solo, store, verified } from '../helpers/setup.js';

test('one-time copy from a standalone keeps data, indexes, settings and views', async () => {
  const db = solo.client.db('shop');
  await db.createCollection('users', { validator: { $jsonSchema: { required: ['email'] } }, validationLevel: 'moderate' });
  await db.collection('users').insertMany([{ noEmail: 1 }], { bypassDocumentValidation: true });
  await db.collection('users').insertMany(Array.from({ length: 2500 }, (_, i) => ({ email: `u${i}`, n: i })));
  await db.collection('users').createIndex({ email: 1 }, { unique: true, partialFilterExpression: { email: { $exists: true } } });
  await db.collection('users').createIndex({ n: -1, email: 1 }, { name: 'mix', hidden: true });
  await db.createCollection('ci', { collation: { locale: 'en', strength: 2 } });
  await db.collection('ci').insertMany([{ _id: 'b' }, { _id: 'A' }, { _id: 'c' }]);
  await db.collection('ci').createIndex({ x: 1 });
  await db.collection('posts').insertOne({ text: 'hello world' });
  await db.collection('posts').createIndex({ text: 'text' }, { weights: { text: 5 } });
  await db.createCollection('log', { capped: true, size: 100000, max: 50 });
  await db.collection('log').insertMany([{ _id: 3 }, { _id: 1 }, { _id: 2 }]);
  if (since(5)) await db.createCollection('temps', { timeseries: { timeField: 't', metaField: 'm' } });
  await db.collection('temps').insertMany([{ t: new Date(), m: 'a', v: 1 }, { t: new Date(), m: 'b', v: 2.5 }]);
  if (since(5, 3)) await db.createCollection('clustered', { clusteredIndex: { key: { _id: 1 }, unique: true } });
  await db.collection('clustered').insertMany([{ _id: 1 }, { _id: 2 }]);
  await db.createCollection('grown', { viewOn: 'users', pipeline: [{ $match: { n: { $gt: 10 } } }] });
  await db.createCollection('empty');

  const job = (await make(solo)).start();
  await finished(job);
  const report = await verified(job);
  assert.deepEqual(problems(report), []);
  assert.equal(report.ok, true);
  const out = dst.client.db('shop');
  assert.equal(await out.collection('users').countDocuments(), 2501);
  assert.equal(await out.collection('grown').countDocuments(), 2489);
  assert.deepEqual((await out.collection('log').find().toArray()).map((d) => d._id), [3, 1, 2]);
  await assert.rejects(out.collection('users').insertOne({ bad: 1 }), /validation/);
  assert.equal((await verified(job, 'quick')).ok, true);
});

test('documents arrive byte for byte identical', async () => {
  const docs = [
    new Map([['_id', new Int32(1)], ['b', 1], ['10', 1], ['2', 1]]),
    { _id: new Double(2), i: new Int32(1), d: new Double(1), l: Long.fromNumber(1), dec: Decimal128.fromString('1.10') },
    { _id: 3, nested: [new Map([['z', 1], ['1', { a: [new Map([['q', 1], ['0', 2]])] }]])], when: new Date(0), nul: null },
    { _id: 4, r: /a/i, ts: new Timestamp({ t: 5, i: 6 }), big: Long.fromString('9007199254740993'), bin: Buffer.from([1, 2]) },
    { _id: new Map([['b', 1], ['1', 2]]), x: 1 },
    { _id: 6, ref: { $ref: 'c', $id: new ObjectId(), $db: 'x', extra: 1 } },
  ];
  await solo.client.db('types').collection('c').insertMany(docs);
  const job = (await make(solo)).start();
  await finished(job);
  assert.equal(job.state.items[0].inexact, 0);
  const raws = async (s) => (await s.client.db('types').collection('c').find({}, { raw: true }).sort({ _id: 1 }).toArray()).map((b) => Buffer.from(b).toString('hex'));
  assert.deepEqual(await raws(dst), await raws(solo));
  assert.deepEqual(problems(await verified(job)), []);
});

test('an interrupted copy resumes from disk and skips nothing, even with mixed _id types', async () => {
  const docs = [];
  for (let i = 0; i < 4000; i++) docs.push({ _id: i, p: 'x'.repeat(200) }, { _id: `s${i}`, p: 'x'.repeat(200) }, { _id: new ObjectId(), p: 'y' }, { _id: { k: i }, p: 'z' });
  await solo.client.db('big').collection('mixed').insertMany(docs);
  const job = (await make(solo)).start();
  await waitFor(() => job.state.items[0].copied >= 3000, 'some progress');
  await job.pause();
  assert.equal(job.state.status, 'paused');
  const at = job.state.items[0].copied;
  assert.ok(at < docs.length, `paused at ${at}`);
  const again = Job.resume({ store, source: await link(solo, 'source'), target: await link(dst, 'target'), id: job.state.id }).start();
  await finished(again);
  assert.equal(again.state.items[0].copied, docs.length);
  assert.deepEqual(problems(await verified(again)), []);
});

test('verifying says what it is comparing, one row for each collection', async () => {
  const db = solo.client.db('p');
  await db.collection('many').insertMany(Array.from({ length: 1200 }, (_, i) => ({ _id: i })));
  await db.collection('empty').createIndex({ a: 1 });
  const job = (await make(solo)).start();
  await finished(job);
  await dst.client.db('p').collection('many').deleteOne({ _id: 7 });
  for (const [mode, total] of [['full', 1200], ['quick', 1000]]) {
    job.startVerify(mode);
    const { items } = job.view().verify;
    assert.deepEqual(items.map((i) => [i.db, i.name, i.total]).sort(), [['p', 'empty', 0], ['p', 'many', total]]);
    const seen = new Set();
    for (const row of items) { let phase = row.phase; Object.defineProperty(row, 'phase', { get: () => phase, set: (v) => { phase = v; seen.add(v); } }); }
    await job.verifying;
    const many = items.find((i) => i.name === 'many');
    assert.deepEqual([many.phase, many.checked, many.total], ['done', total, total]);
    assert.deepEqual([...seen], ['settings', 'counting', 'documents', 'indexes', 'done']);
    if (mode === 'full') assert.ok(many.problems > 0);
    assert.equal(items.find((i) => i.name === 'empty').problems, 0);
  }
});

test('verify notices changed, missing and extra documents and indexes', async () => {
  const s = solo.client.db('v').collection('c');
  await s.insertMany([{ _id: 1, a: 1 }, { _id: 2, a: 2 }, { _id: 3, a: 3 }]);
  await s.createIndex({ a: 1 });
  const job = (await make(solo)).start();
  await finished(job);
  const t = dst.client.db('v').collection('c');
  await t.updateOne({ _id: 1 }, { $set: { a: new Double(1.5) } });
  await t.deleteOne({ _id: 2 });
  await t.insertMany([{ _id: 8 }, { _id: 9 }]);
  await t.dropIndex('a_1');
  const [r] = (await verified(job)).results;
  assert.equal(r.missing, 1); assert.equal(r.different, 1); assert.equal(r.targetCount, 4);
  assert.ok(r.problems.some((p) => /Indexes/.test(p)));
});
