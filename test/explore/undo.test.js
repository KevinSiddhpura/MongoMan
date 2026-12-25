import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Double, Long } from 'mongodb';
import * as x from '../../src/explore/explore.js';
import { Undo } from '../../src/explore/undo.js';
import { packId } from '../../src/shared/bson.js';
import { rs } from '../helpers/setup.js';

const link = { id: 'a', get client() { return rs.client; } };
const at = { db: 'look', name: 'people' };
const coll = () => rs.client.db('look').collection('people');
const raw = async (_id) => { const [d] = await coll().find({ _id }, { raw: true }).toArray(); return d ? Buffer.from(d) : null; };
const fails = (work, title) => assert.rejects(work, (e) => { assert.match(e.title ?? String(e), title); return true; });
const shown = async (_id) => x.findOne(link, { ...at, id: packId(_id) });
async function edit(undo, _id, change) { const d = await shown(_id); return x.replace(link, { ...at, id: d.id, version: d.version, text: change(d.text) }, (c) => undo.keep(link, at, c)); }
async function remove(undo, _id) { const d = await shown(_id); return x.remove(link, { ...at, id: d.id, version: d.version }, (c) => undo.keep(link, at, c)); }

test('edits and deletions are taken back one by one, to the exact same bytes', async () => {
  const undo = new Undo();
  await coll().insertOne({ _id: 1, price: new Double(5), big: Long.fromNumber(7), list: [{ a: 1 }] });
  const first = await raw(1);
  await edit(undo, 1, (t) => t.replace('"a": 1', '"a": 2'));
  // MongoDB moves _id to the front by itself, which isn't somebody else's change.
  await edit(undo, 1, () => '{ "name": "Asha", "_id": 1 }');
  await remove(undo, 1);
  assert.deepEqual(undo.view(link, at), { count: 3, last: 'delete' });
  assert.equal(await raw(1), null);
  assert.deepEqual(await undo.back(link, at), { was: 'delete' });
  assert.equal((await coll().findOne({ _id: 1 })).name, 'Asha');
  assert.deepEqual(await undo.back(link, at), { was: 'edit' });
  assert.equal((await coll().findOne({ _id: 1 })).list[0].a, 2);
  await undo.back(link, at);
  assert.equal(Buffer.compare(await raw(1), first), 0);
  assert.deepEqual(undo.view(link, at), { count: 0, last: null });
  assert.throws(() => undo.back(link, at), { title: /nothing to undo/ });
});

test('what somebody else did since then is never lost', async () => {
  const undo = new Undo();
  await coll().insertMany([{ _id: 1, n: 1 }, { _id: 2, n: 1 }]);
  await edit(undo, 1, (t) => t.replace('"n": 1', '"n": 2'));
  await coll().updateOne({ _id: 1 }, { $set: { n: 3 } });
  await fails(undo.back(link, at), /changed again/);
  assert.equal((await coll().findOne({ _id: 1 })).n, 3);
  assert.equal(undo.view(link, at).count, 1, 'it can be tried again');
  await coll().deleteOne({ _id: 1 });
  await fails(undo.back(link, at), /changed again/);
  await remove(undo, 2);
  await coll().insertOne({ _id: 2, n: 'theirs' });
  await fails(undo.back(link, at), /already a document/);
  assert.equal((await coll().findOne({ _id: 2 })).n, 'theirs');
});

test('saving without a change adds nothing, and each place has its own list', async () => {
  const undo = new Undo();
  await coll().insertOne({ _id: 1, n: 1 });
  await edit(undo, 1, (t) => t);
  assert.equal(undo.view(link, at).count, 0);
  await remove(undo, 1);
  for (const [l, w] of [[{ id: 'b' }, at], [link, { db: 'look', name: 'other' }], [link, { db: 'x', name: 'people' }]]) assert.equal(undo.view(l, w).count, 0);
  undo.forget(link, { db: 'look', name: 'other' });
  undo.forget({ id: 'b' });
  assert.equal(undo.view(link, at).count, 1);
  undo.forget(link, { db: 'look' });
  assert.equal(undo.view(link, at).count, 0);
});

test('only the newest are kept, and never too much', async () => {
  const undo = new Undo();
  const { BSON } = await import('mongodb');
  for (let i = 0; i < 60; i++) undo.keep(link, at, { before: Buffer.from(BSON.serialize({ _id: i })) });
  assert.equal(undo.view(link, at).count, 50);
  const big = Buffer.from(BSON.serialize({ _id: 1, text: 'x'.repeat(15e6) }));
  for (let i = 0; i < 6; i++) undo.keep(link, at, { before: big });
  assert.equal(undo.view(link, at).count, 4);
});
