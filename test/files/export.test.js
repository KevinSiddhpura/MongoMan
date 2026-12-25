import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { BSON, Decimal128, Double, Int32, Long, ObjectId } from 'mongodb';
import { csvCell, ExportJob, safeName } from '../../src/files/export.js';
import { everything } from '../../src/explore/explore.js';
import { inventory } from '../../src/shared/inventory.js';
import { tempDir } from '../helpers/harness.js';
import { dst, link, solo } from '../helpers/setup.js';

async function run(options, only = () => true) {
  const source = await link(solo, 'source');
  const items = (await inventory(source.client)).filter(only);
  const job = new ExportJob({ link: source, items, folder: tempDir(), ...options }).start();
  await job.done;
  return { job, read: (f) => fs.readFileSync(path.join(job.folder, f)) };
}
const id = new ObjectId('65a000000000000000000001');
const sample = () => solo.client.db('shop').collection('things').insertMany([
  { _id: id, name: 'Zoë "Z", Inc', n: new Int32(1), big: Long.fromString('9007199254740993'), at: new Date(0), address: { city: 'Pune', geo: { lat: new Double(1.5) } }, tags: ['a', 'b'] },
  new Map([['_id', new Int32(2)], ['name', '=1+1'], ['10', 'x'], ['2', 'y'], ['price', Decimal128.fromString('1.10')]]),
]);

test('JSON keeps field order and large integers', async () => {
  await sample();
  const { job, read } = await run({ format: 'json' });
  assert.equal(job.state.status, 'done', JSON.stringify(job.state));
  const text = read('shop/things.json').toString();
  assert.equal(JSON.parse(text).length, 2);
  assert.match(text, /"\$numberLong":"9007199254740993"/);
  assert.match(text, /"name":"=1\+1","10":"x","2":"y"/);
  const lines = (await run({ format: 'jsonl', exact: true, gzip: true })).read('shop/things.jsonl.gz');
  const docs = gunzipSync(lines).toString().trim().split('\n').map((l) => BSON.EJSON.parse(l, { relaxed: false }));
  assert.equal(docs[0].n._bsontype, 'Int32');
  assert.ok(docs[0]._id.equals(id));
});

test('CSV has a column for every field and is safe to open in a spreadsheet', async () => {
  await sample();
  const lines = (await run({ format: 'csv' })).read('shop/things.csv').toString().split('\r\n');
  assert.equal(lines[0], '\ufeff_id,name,n,big,at,address.city,address.geo.lat,tags,10,2,price');
  assert.equal(lines[1], '65a000000000000000000001,"Zoë ""Z"", Inc",1,9007199254740993,1970-01-01T00:00:00.000Z,Pune,1.5,"[""a"",""b""]",,,');
  assert.equal(lines[2], "2,'=1+1,,,,,,,x,y,1.10");
  assert.equal(csvCell(new Int32(-5)), '-5', 'negative numbers stay numbers');
});

test('a filter and a limit narrow the export', async () => {
  await solo.client.db('f').collection('c').insertMany(Array.from({ length: 50 }, (_, i) => ({ _id: i, even: i % 2 === 0 })));
  const { read } = await run({ format: 'json', filter: '{"even": true}', limit: 5 });
  assert.deepEqual(JSON.parse(read('f/c.json')).map((d) => d._id), [0, 2, 4, 6, 8]);
  await assert.rejects(run({ format: 'json', filter: '{even: true}' }), /isn't valid/);
  await assert.rejects(run({ format: 'json', folder: path.join(tempDir(), 'missing') }), /doesn't exist/);
  await assert.rejects(run({ format: 'json', folder: 'relative' }), /full path/);
});

test('cancelling leaves no half finished file', async () => {
  await solo.client.db('big').collection('c').insertMany(Array.from({ length: 20000 }, (_, i) => ({ i, pad: 'x'.repeat(500) })));
  const source = await link(solo, 'source');
  const job = new ExportJob({ link: source, items: await inventory(source.client), format: 'json', folder: tempDir() }).start();
  setTimeout(() => job.cancel(), 30);
  await job.done;
  assert.equal(job.state.status, 'cancelled');
  assert.deepEqual(fs.readdirSync(path.join(job.folder, 'big')), []);
});

test('file names are safe on every system', () => {
  const taken = new Set();
  assert.equal(safeName('a/b:c', taken), 'a%2Fb%3Ac');
  assert.equal(safeName('CON', taken), '_CON');
  assert.equal(safeName('Users', taken), 'Users');
  assert.equal(safeName('users', taken), 'users (2)');
  assert.ok(!safeName('..', taken).endsWith('.'));
});

const folder = process.env.MONGO_TOOLS ?? 'C:/Program Files/MongoDB/Tools/100/bin';
const tools = ['mongorestore', 'mongorestore.exe'].map((f) => path.join(folder, f)).find((f) => fs.existsSync(f)) ?? 'missing';
test('a backup restores with the official mongorestore tool', { skip: !fs.existsSync(tools) && 'mongorestore is not installed' }, async () => {
  await sample();
  await solo.client.db('shop').collection('things').createIndex({ name: 1 }, { unique: true });
  await solo.client.db('shop').createCollection('cheap', { viewOn: 'things', pipeline: [{ $match: { n: 1 } }] });
  for (const gzip of [false, true]) {
    await dst.client.db('shop').dropDatabase();
    const { job } = await run({ format: 'bson', gzip });
    assert.equal(job.state.status, 'done', JSON.stringify(job.state));
    const result = spawnSync(tools, [`--uri=${dst.uri}`, ...(gzip ? ['--gzip'] : []), job.folder], { encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    const raw = async (s) => (await s.client.db('shop').collection('things').find({}, { raw: true }).sort({ _id: 1 }).toArray()).map((b) => Buffer.from(b).toString('hex'));
    assert.deepEqual(await raw(dst), await raw(solo));
    assert.ok((await dst.client.db('shop').collection('things').indexes()).some((i) => i.name === 'name_1' && i.unique));
    assert.equal(await dst.client.db('shop').collection('cheap').countDocuments(), 1);
  }
});

test('a search or an aggregation from Explore is saved in full, in its order', async () => {
  await solo.client.db('shop').collection('many').insertMany(Array.from({ length: 250 }, (_, n) => ({ n, city: n % 2 ? 'Pune' : 'Oslo', secret: 'x' })));
  const only = (c) => c.name === 'many';
  const found = await run({ format: 'jsonl', find: everything({ rules: [{ field: 'city', op: 'is', value: 'Pune' }], sort: 'n', down: true, limit: '20', skip: 40 }) }, only);
  assert.equal(found.job.state.status, 'done', JSON.stringify(found.job.state));
  const docs = found.read('shop/many.jsonl').toString().trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([docs.length, docs[0].n, docs.at(-1).n], [125, 249, 1], 'every page, not only the one on screen');
  const part = await run({ format: 'csv', find: everything({ filter: '{ n: { $lt: 2 } }', fields: '{ n: 1, _id: 0 }', sortText: '{ n: 1 }' }) }, only);
  assert.equal(part.read('shop/many.csv').toString(), '\ufeffn\r\n0\r\n1\r\n');
  const sums = await run({ format: 'csv', find: everything({ kind: 'steps', stages: [{ op: '$group', body: '{ _id: "$city", n: { $sum: 1 } }' }, { op: '$sort', body: '{ _id: 1 }' }] }) }, only);
  assert.equal(sums.read('shop/many.csv').toString(), '\ufeff_id,n\r\nOslo,125\r\nPune,125\r\n');
  assert.throws(() => everything({ kind: 'steps', stages: [{ op: '$out', body: '"gone"' }] }), { title: /write/ });
  await assert.rejects(run({ format: 'bson', find: everything({ rules: [] }) }, only), { title: /BSON/ });
});
