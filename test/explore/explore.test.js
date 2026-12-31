import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Binary, BSONRegExp, Decimal128, Double, Int32, Long, MaxKey, MinKey, ObjectId, Timestamp } from 'mongodb';
import { createApp } from '../../src/app.js';
import { decode, encode } from '../../src/shared/bson.js';
import * as x from '../../src/explore/explore.js';
import { read, write } from '../../src/shared/text.js';
import { tempDir, waitFor } from '../helpers/harness.js';
import { rs } from '../helpers/setup.js';

const link = { get client() { return rs.client; } };
const at = { db: 'look', name: 'people' };
const fails = (work, title) => assert.rejects(work, (e) => { assert.match(e.title ?? String(e), title); return true; });

const people = () => rs.client.db('look').collection('people').insertMany(Array.from({ length: 50 }, (_, i) => ({ n: i, name: `P.${i}`, city: i % 2 ? 'Pune' : 'Delhi', zip: i % 2 ? '42' : 42, on: new Date(Date.UTC(2024, 0, 1 + i)), ...(i < 5 ? { extra: { deep: [i] } } : {}) })));
test('every data type survives being shown and read back', () => {
  const doc = new Map([['b', new Int32(5)], ['10', new Double(5)], ['2', new Double(5.5)], ['neg', new Double(-0)], ['nan', new Double(NaN)], ['inf', new Double(-Infinity)], ['long', Long.fromNumber(5)], ['huge', Long.fromString('9223372036854775807')], ['big', Long.fromNumber(3e9)],
    ['dec', Decimal128.fromString('1.10')], ['id', new ObjectId()], ['at', new Date('2020-01-02T03:04:05.006Z')], ['old', new Date(-1e14)], ['bin', new Binary(Buffer.from('hey'))], ['re', new BSONRegExp('a/b"', 'i')], ['ts', new Timestamp({ t: 5, i: 6 })],
    ['min', new MinKey()], ['max', new MaxKey()], ['none', null], ['yes', true], ['text', 'line\n"quote" \\ é \u2028'], ['empty', {}], ['list', [1, [], { a: 'b' }]], ['in', new Map([['1', 'x'], ['0', 'y']])]]);
  const raw = encode(doc);
  const text = write(decode(raw).doc);
  assert.equal(Buffer.compare(encode(read(text)), raw), 0, text);
  assert.match(text, /"b": 5,\n/);
});

test('reads the usual shell style, and explains mistakes', () => {
  const v = read(`{ name: 'Asha', _id: ObjectId("65f000000000000000000001"), at: ISODate("2024-01-01T00:00:00Z"), n: NumberLong(5), r: /^a/i, 'a.b': {$gt: 1}, } // done`);
  assert.equal(v._id.toString(), '65f000000000000000000001');
  assert.equal(v.at.toISOString(), '2024-01-01T00:00:00.000Z');
  assert.equal(v.n._bsontype, 'Long');
  assert.equal(v.r.options, 'i');
  for (const bad of ['{', '{a:}', '{a:1 b:2}', '{a:1,a:2}', '{a:Pune}', '{a:"x}', '[1', '{a:1}}', '{a:99999999999999999999}', '{"$oid":"zz"}', '{a:ISODate("nope")}', '']) assert.throws(() => read(bad), (e) => e.title === 'That text can\'t be read' && /line \d/.test(e.detail), bad);
});

test('finds, sorts, pages, counts and explains', async () => {
  await people();
  const q = (rules, more = {}) => ({ ...at, rules: rules.map(([field, op, value]) => ({ field, op, value })), ...more });
  const many = async (...rules) => (await x.count(link, q(rules))).count;
  const page = await x.find(link, q([], { sort: 'n', down: true, limit: 20, skip: 20 }));
  assert.equal(page.docs.length, 20);
  assert.equal(page.more, true);
  assert.equal(read(page.docs[0].text).n.valueOf(), 29);
  assert.ok(page.docs.every((d) => d.editable));
  assert.equal(await many(['zip', 'is', '42']), 50, 'text and number');
  assert.equal(await many(['city', 'is', 'Pune']), 25);
  assert.equal(await many(['city', 'not', 'Pune']), 25);
  assert.equal(await many(['name', 'has', 'p.1']), 11, 'the dot is just a dot');
  assert.equal(await many(['n', 'more', '39'], ['city', 'is', 'Pune']), 5);
  assert.equal(await many(['on', 'is', '2024-01-02']), 1);
  assert.equal(await many(['on', 'more', '2024-01-02']), 48);
  assert.equal(await many(['on', 'less', '2024-01-02']), 1);
  assert.equal(await many(['extra', 'exists']), 5);
  assert.equal(await many(['extra', 'missing']), 45);
  assert.equal((await x.count(link, q([['n', 'is', '1'], ['n', 'is', '2']], { any: true }))).count, 2);
  assert.equal((await x.count(link, { ...at, filter: '{ n: { $lt: 3 } }' })).count, 3);
  assert.equal((await x.find(link, { ...at, filter: '{n:1}', fields: '{n:1}' })).docs[0].editable, false, 'part of a document');
  const plan = await x.explain(link, q([['n', 'is', '1']]));
  assert.deepEqual([plan.scan, plan.read, plan.found], [true, 50, 1]);
  await fails(x.find(link, { ...at, filter: '{ $nope: 1 }' }), /didn't accept/);
  await fails(x.find(link, { ...at, filter: '[1]' }), /curly/);
  await fails(x.find(link, { db: 'admin', name: 'system.users' }), /can't be opened/);
});

test('pages of a sorted list hold every document once, with or without an index', async () => {
  const coll = rs.client.db('look').collection('ties');
  await coll.insertMany(Array.from({ length: 300 }, (_, i) => ({ n: i, city: i % 3 ? 'Pune' : 'Delhi', pad: 'x'.repeat((i * 37) % 200) })));
  const pages = async (more) => { const seen = []; for (let skip = 0; skip < 300; skip += 20) seen.push(...(await x.find(link, { db: 'look', name: 'ties', limit: 20, skip, ...more })).docs.map((d) => read(d.text))); return seen; };
  const every = (docs) => assert.equal(new Set(docs.map((d) => String(d._id))).size, 300);
  for (const more of [{ rules: [], sort: 'city' }, { rules: [], sort: 'city', down: true }, { filter: '', sortText: '{ city: -1, gone: 1 }' }, { rules: [], sort: 'gone' }]) every(await pages(more));
  await coll.createIndex({ city: 1 });
  every(await pages({ rules: [], sort: 'city' }));
  every(await pages({ rules: [], sort: 'city', down: true }));
  assert.equal((await pages({ filter: '', sortText: '{ _id: -1 }' }))[0].n.valueOf(), 299);
  await rs.client.db('look').createCollection('tied', { viewOn: 'ties', pipeline: [] });
  assert.equal((await x.find(link, { db: 'look', name: 'tied', type: 'view', rules: [], sort: 'city' })).docs.length, 20);
});

test('describes fields and runs steps, but never lets them write', async () => {
  await people();
  const { fields, sampled } = await x.fields(link, at);
  const f = Object.fromEntries(fields.map((v) => [v.path, v]));
  assert.equal(sampled, 50);
  assert.deepEqual(f.zip.kinds, [{ kind: 'Number', n: 25 }, { kind: 'Text', n: 25 }].sort((a, b) => f.zip.kinds.findIndex((k) => k.kind === a.kind) - f.zip.kinds.findIndex((k) => k.kind === b.kind)));
  assert.equal(f['extra.deep'].share, 0.1);
  assert.deepEqual([f.n.low, f.n.high, f.n.unique], [0, 49, true]);
  assert.equal(f.city.top.length, 2);
  const run = (...stages) => x.aggregate(link, { ...at, stages: stages.map(([op, body]) => ({ op, body })) });
  assert.match((await run(['$match', '{city:"Pune"}'], ['$group', '{_id:"$city", total:{$sum:1}}'])).docs[0].text, /"total": 25/);
  for (const op of ['$out', '$merge']) await fails(run([op, '"stolen"']), /write/);
  await fails(run(['$facet', '{a:[{$out:"stolen"}]}']), /didn't accept/);
  await fails(run(['$match', '{']), /Step 1/);
  assert.equal(await rs.client.db('look').listCollections({ name: 'stolen' }).hasNext(), false);
});

test('adds, edits and removes one document, without losing anyone\'s changes', async () => {
  const coll = rs.client.db('look').collection('edits');
  const q = { db: 'look', name: 'edits' };
  await coll.createIndex({ email: 1 }, { unique: true });
  await x.insert(link, { ...q, text: '{ "10": "ten", "2": "two", email: "a", n: { "$numberDouble": "5.0" } }' });
  assert.equal((await x.insert(link, { ...q, text: '[{email:"b"},{email:"c"}]' })).added, 2);
  await fails(x.insert(link, { ...q, text: '{email:"a"}' }), /already exists/);
  await fails(x.insert(link, { ...q, text: '{$set:{a:1}}' }), /start with \$/);
  const [doc] = (await x.find(link, { ...q, filter: '{email:"a"}' })).docs;
  assert.match(doc.text, /"10": "ten",\n {2}"2": "two"/, 'field order is kept');
  const edited = await x.replace(link, { ...q, id: doc.id, version: doc.version, text: doc.text.replace('"two"', '"TWO"') });
  assert.match(edited.text, /TWO[\s\S]*"\$numberDouble": "5.0"/);
  await fails(x.replace(link, { ...q, id: doc.id, version: doc.version, text: doc.text }), /Someone else/);
  await fails(x.remove(link, { ...q, id: doc.id, version: doc.version }), /Someone else/);
  await fails(x.replace(link, { ...q, id: doc.id, version: edited.version, text: edited.text.replace(/"\$oid": "\w+"/, '"$oid": "65f000000000000000000009"') }), /_id can't/);
  await fails(x.replace(link, { ...q, id: doc.id, version: edited.version, text: edited.text.replace('"email": "a"', '"email": "b"') }), /already exists/);
  await x.remove(link, { ...q, id: doc.id, version: edited.version });
  assert.equal(await coll.countDocuments(), 2);
  await fails(x.findOne(link, { ...q, id: doc.id }), /gone/);
});

test('manages indexes and collections, and leaves views alone', async () => {
  const q = { db: 'look', name: 'made' };
  await x.createCollection(link, q);
  await fails(x.createCollection(link, q), /already exists/);
  for (const bad of [{ db: 'a b', name: 'x' }, { db: 'look', name: 'system.js' }, { db: 'config', name: 'x' }, { db: 'look', name: '' }]) await fails(x.createCollection(link, bad), /can't be opened/);
  const { name } = await x.addIndex(link, { ...q, keys: [{ field: 'z', kind: 'down' }, { field: '1', kind: 'up' }], unique: true });
  await x.addIndex(link, { ...q, keys: [{ field: 'at', kind: 'up' }], days: '7' });
  const list = await x.indexes(link, q);
  assert.deepEqual(list.find((i) => i.name === name).fields, [{ field: 'z', kind: 'down' }, { field: '1', kind: 'up' }]);
  assert.equal(list.find((i) => i.expires).expires, 604800);
  await x.dropIndex(link, { ...q, index: name });
  for (const index of ['_id_', '*']) await fails(x.dropIndex(link, { ...q, index }), /can't be removed/);
  assert.equal((await x.indexes(link, q)).length, 2);
  await rs.client.db('look').createCollection('seen', { viewOn: 'people', pipeline: [] });
  await fails(x.insert(link, { db: 'look', name: 'seen', text: '{a:1}' }), /view/);
  await fails(x.dropCollection(link, { ...q, confirm: 'mad' }), /confirm/);
  await x.dropCollection(link, { ...q, confirm: 'made' });
  assert.equal(await rs.client.db('look').listCollections({ name: 'made' }).hasNext(), false);
  await rs.client.db('spare').collection('a').insertOne({ a: 1 });
  await rs.client.db('spare2').collection('a').insertOne({ a: 1 });
  for (const confirm of [undefined, '', 'Spare', 'spare2']) await fails(x.dropDatabase(link, { db: 'spare', confirm }), /confirm/);
  for (const db of ['admin', 'local', 'config', '', undefined, { $ne: 1 }]) await fails(x.dropDatabase(link, { db, confirm: db }), /can't be deleted/);
  await x.dropDatabase(link, { db: 'spare', confirm: 'spare' });
  const left = (await rs.client.db('admin').admin().listDatabases()).databases.map((d) => d.name);
  assert.ok(!left.includes('spare') && left.includes('spare2') && left.includes('look'));
});

test('nothing can be changed until changes are turned on', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (path, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-mongoman': '1' } }); return { ok: r.ok, ...(await r.json()) }; };
  try {
    const add = { side: 'source', db: 'look', name: 'locked', text: '{a:1}' };
    await rs.client.db('look').createCollection('locked');
    assert.equal((await call('explore/find', add)).ok, false, 'not connected');
    await call('connect', { side: 'source', uri: rs.uri });
    const seen = await call('explore/find', add);
    assert.equal(seen.ok, true, JSON.stringify(seen));
    for (const path of ['insert', 'replace', 'remove', 'index/add', 'index/remove', 'collection/add', 'collection/remove', 'database/remove']) assert.equal((await call(`explore/${path}`, add)).title, 'Changes are turned off', path);
    assert.equal((await call('explore/unlock', { side: 'source', on: true })).ok, true);
    assert.equal((await call('explore/insert', add)).added, 1);
    await call('connect', { side: 'source', uri: rs.uri });
    assert.equal((await call('explore/insert', add)).title, 'Changes are turned off', 'off again after reconnecting');
    assert.equal(await rs.client.db('look').collection('locked').countDocuments(), 1);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});

test('a search that nobody waits for any more stops on the server too', async () => {
  const { server, shutdown } = createApp({ dataDir: tempDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (path, body, signal) => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-mongoman': '1' }, signal });
  const slow = async () => (await rs.client.db('admin').aggregate([{ $currentOp: {} }, { $match: { ns: 'look.slow', active: true } }]).toArray()).length;
  const filter = '{ $expr: { $function: { body: "function () { sleep(300); return true; }", args: [], lang: "js" } } }';
  try {
    await rs.client.db('look').collection('slow').insertMany(Array.from({ length: 60 }, (_, i) => ({ _id: i })));
    await ask('connect', { side: 'source', uri: rs.uri });
    const questions = { find: { filter }, count: { filter }, fields: { filter }, aggregate: { stages: [{ op: '$match', body: filter }] } };
    for (const [path, question] of Object.entries(questions)) {
      const stop = new AbortController();
      const answer = ask(`explore/${path}`, { side: 'source', db: 'look', name: 'slow', type: 'collection', ...question }, stop.signal);
      await waitFor(slow, `${path} to start`, 5000);
      stop.abort();
      await assert.rejects(answer);
      await waitFor(async () => !await slow(), `${path} to stop`, 5000);
    }
    assert.equal((await ask('explore/find', { side: 'source', db: 'look', name: 'slow' })).ok, true, 'the connection still works');
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});
