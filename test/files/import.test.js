import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { Decimal128, Double, Int32, Long, ObjectId } from 'mongodb';
import { ExportJob } from '../../src/files/export.js';
import { CsvRows, ImportJob, inspectImport, JsonDocuments } from '../../src/files/import.js';
import { inventory } from '../../src/shared/inventory.js';
import { tempDir } from '../helpers/harness.js';
import { dst, link, solo } from '../helpers/setup.js';

const folder = tempDir();
let n = 0;
const save = (content, ext = 'csv') => { const file = path.join(folder, `people ${++n}.${ext}`); fs.writeFileSync(file, content); return file; };
async function run(file, options = {}) {
  const job = new ImportJob({ link: await link(solo, 'target'), file, db: 'in', name: 'c', ...options }).start();
  await job.done;
  return job.state;
}
const all = (name = 'c') => solo.client.db('in').collection(name).find({}, { promoteValues: false }).toArray();
const plainAll = () => solo.client.db('in').collection('c').find({}, { projection: { _id: 0 } }).toArray();
const inPieces = (make, text, size) => { const s = make(); const out = []; for (let i = 0; i < text.length; i += size) out.push(...s.push(text.slice(i, i + size))); return [...out, ...s.end()]; };

test('files are split the same way, whatever size the pieces are', () => {
  const csv = 'a,b\r\n"x ""y"", z","two\nlines"\r\n\r\n1,\n"",""\rlast,"q"';
  const rows = [[1, ['a', 'b']], [2, ['x "y", z', 'two\nlines']], [5, ['1', '']], [6, ['', '']], [7, ['last', 'q']]];
  const json = '[ {"a":"}\\"]"},\n{"b":[{"c":1}]}\n]\n';
  for (const size of [1, 2, 3, 7, 1000]) {
    assert.deepEqual(inPieces(() => new CsvRows(','), csv, size).map((r) => [r.line, r.cells]), rows, `pieces of ${size}`);
    assert.deepEqual(inPieces(() => new JsonDocuments(), json, size), [{ line: 1, text: '{"a":"}\\"]"}' }, { line: 2, text: '{"b":[{"c":1}]}' }], `pieces of ${size}`);
  }
  assert.equal(inPieces(() => new JsonDocuments(), '{"a":1}\n{"a":2}\n\n{"a":3}', 5).length, 3);
});

test('CSV columns get the right data types, and codes stay text', async () => {
  const file = save('name,age,price,code,big,active,joined,ref,tags,address.city,address.zip,mixed\n'
    + 'Asha,31,1.5,007,9007199254740993,true,2024-02-29,65a000000000000000000001,"[""a"",1]",Pune,411001,5\n'
    + 'Zoë,,2,12E4,1,FALSE,2024-03-01T10:00:00+05:30,65a000000000000000000002,[],,,N/A\n');
  const look = await inspectImport({ file });
  assert.deepEqual(look.columns.map((c) => c.guess), ['text', 'number', 'number', 'text', 'number', 'boolean', 'date', 'id', 'json', 'text', 'number', 'text']);
  assert.equal(look.count, 2);
  const state = await run(file);
  assert.equal(state.status, 'done', JSON.stringify(state));
  const [a, b] = await all();
  assert.equal(a.age._bsontype, 'Int32');
  assert.equal(a.price._bsontype, 'Double');
  assert.equal(b.price._bsontype, 'Double', 'one type for the whole column');
  assert.equal(a.big.toString(), '9007199254740993');
  assert.equal(a.code, '007');
  assert.equal(b.code, '12E4');
  assert.equal(b.active, false);
  assert.equal(b.joined.toISOString(), '2024-03-01T04:30:00.000Z');
  assert.ok(a.ref instanceof ObjectId);
  assert.equal(a.tags[0], 'a');
  assert.deepEqual(Object.keys(a.address), ['city', 'zip']);
  assert.equal('age' in b || 'address' in b, false, 'empty cells are left out');
  assert.equal(a.mixed, '5');
});

test('a type is settled by the whole file, not only by its start', async () => {
  const state = await run(save(`v\n${'1\n'.repeat(5000)}unknown\n`));
  assert.equal(state.status, 'done');
  assert.equal(state.items[0].total, 5001);
  assert.equal(await solo.client.db('in').collection('c').countDocuments({ v: '1' }), 5000);
});

test('what was exported comes back the same', async () => {
  const docs = [
    { _id: new ObjectId(), n: new Int32(1), d: new Double(2), big: Long.fromString('9007199254740993'), dec: Decimal128.fromString('1.10'), at: new Date(0), list: [new Int32(1), { a: 'b' }], text: '=1+1', nested: { x: { y: null } } },
    new Map([['_id', new Int32(2)], ['10', 'x'], ['2', 'y']]),
  ];
  await solo.client.db('shop').collection('things').insertMany(docs);
  const source = await link(solo, 'source');
  const items = (await inventory(source.client)).filter((c) => c.db === 'shop');
  for (const [format, gzip] of [['json', false], ['jsonl', true]]) {
    const out = new ExportJob({ link: source, items, folder, format, gzip, exact: true }).start();
    await out.done;
    const state = await run(path.join(out.folder, out.state.items[0].file), { name: format });
    assert.equal(state.status, 'done', JSON.stringify(state.error));
    const raw = (db, name) => solo.client.db(db).collection(name).find({}, { raw: true }).toArray();
    assert.deepEqual((await raw('in', format)).map((b) => Buffer.from(b).toString('hex')), (await raw('shop', 'things')).map((b) => Buffer.from(b).toString('hex')), format);
  }
  const csv = new ExportJob({ link: source, items, folder, format: 'csv' }).start();
  await csv.done;
  assert.equal((await run(path.join(csv.folder, csv.state.items[0].file))).status, 'done');
  assert.equal((await plainAll())[0].text, '=1+1');
});

test('one mistake anywhere means nothing is saved', async () => {
  const good = '{"a":1}\n'.repeat(3000);
  for (const [file, options, title] of [
    [save(`${good}{"a":}`, 'jsonl'), {}, /Line 3001 can't be read/],
    [save(`${good}{"a":1`, 'jsonl'), {}, /ends too early/],
    [save('[{"a":1},{"a":2}', 'json'), {}, /ends too early/],
    [save('[1,2]', 'json'), {}, /can't be read as JSON/],
    [save('[{"a":1}] x', 'json'), {}, /can't be read as JSON/],
    [save('[{"$a":1}]', 'json'), {}, /field called "\$a"/],
    [save('[{"_id":[1]}]', 'json'), {}, /_id/],
    [save('a,b\n1,"2\n3,4'), {}, /quote is never closed/],
    [save('a,b\n1,2\n1,2,3\n'), {}, /Line 3 has more values/],
    [save('a,a.b\n1,2\n'), {}, /fills both/],
    [save('a\n5\nx\n'), { columns: [{ name: 'a', type: 'number' }] }, /Line 3: "x" isn't a number/],
    [save('a\n'), {}, /no documents/],
    [save('[]', 'json'), {}, /no documents/],
    [save(gzipSync('a\n1\n').subarray(0, 15), 'csv.gz'), {}, /damaged/],
  ]) {
    const state = await run(file, options);
    assert.equal(state.status, 'failed', String(title));
    assert.match(state.error.title, title);
    assert.ok(state.error.fix, `${title} says what to do`);
    assert.deepEqual(await solo.client.db('in').listCollections().toArray(), [], String(title));
  }
  await assert.rejects(() => inspectImport({ file: save('') }), { title: /empty/ });
  await assert.rejects(() => inspectImport({ file: save('PK\x03\x04zzz') }), { title: /Excel/ });
  await assert.rejects(() => inspectImport({ file: save(Buffer.from('d0cf11e0a1b11ae1', 'hex'), 'xls') }), { title: /Excel/, detail: /older/ });
  await assert.rejects(() => inspectImport({ file: 'people.csv' }), { title: /full path/ });
});

test('documents that are already there are left alone, and new ones are added', async () => {
  const c = solo.client.db('in').collection('c');
  await c.insertOne({ _id: 1, mine: true });
  const state = await run(save('_id,mine\n1,false\n2,false\n2,false\n'));
  assert.equal(state.status, 'done');
  assert.deepEqual([state.items[0].done, state.report.same, state.report.made], [1, 2, false]);
  assert.equal((await c.findOne({ _id: 1 })).mine, true);
  await solo.client.db('in').createCollection('strict', { validator: { age: { $gte: 18 } } });
  const strict = await run(save('age\n10\n20\n'), { name: 'strict' });
  assert.deepEqual([strict.items[0].done, strict.report.refused], [1, 1]);
  assert.match(strict.report.reason, /rules/);
  await solo.client.db('in').createCollection('seen', { viewOn: 'c', pipeline: [] });
  assert.match((await run(save('a\n1\n'), { name: 'seen' })).error.title, /view/);
});

test('separators, old encodings, missing headers and chosen columns work', async () => {
  const semi = await inspectImport({ file: save('sep=;\r\nname;price\r\nA;1,5\r\n') });
  assert.deepEqual([semi.delimiter, semi.columns.map((c) => c.name), semi.count], [';', ['name', 'price'], 1]);
  assert.equal((await inspectImport({ file: save('a\tb, c\n1\t2, 3\n', 'txt') })).delimiter, '\t');
  const old = save(Buffer.from('name\nZo\xeb\n', 'latin1'));
  assert.equal((await inspectImport({ file: old })).oldLetters, true);
  await run(old);
  assert.equal((await plainAll())[0].name, 'Zoë');
  const late = save(Buffer.concat([Buffer.from(`name\n${'plain\n'.repeat(60000)}`), Buffer.from('Zo\xeb\n', 'latin1')]));
  assert.equal((await run(late, { name: 'late' })).status, 'done');
  assert.equal(await solo.client.db('in').collection('late').countDocuments({ name: 'Zoë' }), 1);
  const wide = save(Buffer.from('\ufeffname\tn\nZoë\t1\n', 'utf16le'), 'txt');
  assert.match((await inspectImport({ file: wide })).docs[0], /Zoë/);
  assert.deepEqual((await inspectImport({ file: save(' a ,a,,$b\n1,2,3,4\n') })).columns.map((c) => c.name), ['a', 'a 2', 'Column 3', 'b']);
  await run(save('1,x,9\n2,y,9\n'), { name: 'bare', header: false, columns: [{ name: 'id.n', type: 'text' }, { name: 'letter' }, { use: false }] });
  assert.deepEqual(await solo.client.db('in').collection('bare').find({}, { projection: { _id: 0 } }).toArray(), [{ id: { n: '1' }, letter: 'x' }, { id: { n: '2' }, letter: 'y' }]);
  const twice = await inspectImport({ file: save('a,b\n1,2\n'), columns: [{ name: 'a' }, { name: 'a' }] });
  assert.match(twice.error.title, /Two columns/);
  assert.equal(twice.columns.length, 2);
});

test('cancelling removes a collection the import had just made, but never one that was there', async () => {
  const target = await link(dst, 'target');
  const file = save('{"a":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}\n'.repeat(60000), 'jsonl');
  for (const [name, there] of [['fresh', false], ['old', true]]) {
    const c = dst.client.db('in').collection(name);
    if (there) await c.insertOne({ mine: true });
    const job = new ImportJob({ link: target, file, db: 'in', name });
    const real = job.save.bind(job);
    let batches = 0;
    job.save = async (...a) => { await real(...a); if (++batches === 3) job.cancel(); };
    await job.start().done;
    assert.equal(job.state.status, 'cancelled');
    assert.equal(await c.countDocuments(), there ? 3001 : 0);
    assert.equal(job.state.items[0].done, there ? 3000 : 0);
    assert.equal((await dst.client.db('in').listCollections({ name }).toArray()).length, there ? 1 : 0);
  }
});
