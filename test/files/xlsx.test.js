import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { ImportJob, inspectImport } from '../../src/files/import.js';
import { kindOfFormat, moment, openWorkbook, sheetRows, Xml } from '../../src/files/xlsx.js';
import { tempDir } from '../helpers/harness.js';
import { link, solo } from '../helpers/setup.js';

/** A zip file with these parts in it. */
function zip(parts) {
  const out = []; const list = []; let at = 0;
  for (const [name, text] of Object.entries(parts)) {
    const [raw, title] = [Buffer.from(text), Buffer.from(name)];
    const data = deflateRawSync(raw);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    out.push(head, title, data); list.push(entry, title); at += 30 + title.length + data.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(list.length / 2, 8); end.writeUInt16LE(list.length / 2, 10); end.writeUInt32LE(names.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...out, names, end]);
}
const TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const rels = (list) => `<Relationships>${list.map(([id, type, to]) => `<Relationship Id="${id}" Type="${TYPE}${type}" Target="${to}"/>`).join('')}</Relationships>`;
const sheet = (rows) => `<?xml version="1.0"?><!-- a > b --><worksheet><sheetData>${rows}</sheetData></worksheet>`;
const PEOPLE = sheet(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>born</t></is></c><c r="D1" t="inlineStr"><is><t>paid</t></is></c><c r="E1" t="inlineStr"><is><t>address.city</t></is></c><c r="F1" t="inlineStr"><is><t>sum</t></is></c></row>
<row r="2"/><row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" t="s"><v>3</v></c><c r="C3" s="1"><v>45000</v></c><c r="D3" t="b"><v>1</v></c><c r="E3" t="s"><v>4</v></c><c r="F3"><f>A1&gt;2</f><v>0.30000000000000004</v></c></row>
<row r="5"><c r="A5" t="str"><f>x</f><v>Ravi</v></c><c r="C5" s="2"><v>45000.75</v></c><c r="F5"><v>12</v></c></row>`);
const book = (more = {}) => zip({
  '_rels/.rels': rels([['r1', 'officeDocument', 'xl/workbook.xml']]),
  'xl/workbook.xml': '<workbook><sheets><sheet name="Secret" sheetId="1" state="hidden" r:id="a"/><sheet name="People &amp; pets" sheetId="2" r:id="b"/><sheet name="Other" sheetId="3" r:id="c"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': rels([['a', 'worksheet', 'worksheets/sheet3.xml'], ['b', 'worksheet', 'worksheets/sheet1.xml'], ['c', 'worksheet', '/xl/worksheets/sheet2.xml'], ['s', 'sharedStrings', 'sharedStrings.xml'], ['t', 'styles', 'styles.xml']]),
  'xl/sharedStrings.xml': '<sst><si><t>name</t></si><si><t>code</t></si><si><r><t>As</t></r><r><t>ha &lt;3</t></r><rPh><t>no</t></rPh></si><si><t>007</t></si><si><t>Pune_x000A_West</t></si></sst>',
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': PEOPLE, 'xl/worksheets/sheet2.xml': sheet('<row><c><v>1</v></c></row><row><c><v>2</v></c></row>'), 'xl/worksheets/sheet3.xml': sheet(''), ...more,
});
const folder = tempDir();
let n = 0;
const save = (bytes) => { const file = path.join(folder, `book ${++n}.xlsx`); fs.writeFileSync(file, bytes); return file; };

test('an Excel sheet becomes documents, with the right data types', async () => {
  const file = save(book());
  const look = await inspectImport({ file });
  assert.deepEqual([look.type, look.sheet, look.sheets, look.count, look.error], ['excel', 'People & pets', ['People & pets', 'Other'], 2, null]);
  assert.deepEqual(look.columns.map((c) => c.guess), ['text', 'text', 'date', 'boolean', 'text', 'number']);
  const job = new ImportJob({ link: await link(solo, 'target'), file, db: 'in', name: 'people' }).start();
  await job.done;
  assert.equal(job.state.status, 'done', JSON.stringify(job.state.error));
  assert.deepEqual(await solo.client.db('in').collection('people').find({}, { projection: { _id: 0 } }).toArray(), [
    { name: 'Asha <3', code: '007', born: new Date('2023-03-15'), paid: true, address: { city: 'Pune\nWest' }, sum: 0.3 },
    { name: 'Ravi', born: new Date('2023-03-15T18:00:00Z'), sum: 12 },
  ]);
});

test('another sheet can be chosen, and one without a row of names', async () => {
  const file = save(book());
  assert.deepEqual((await inspectImport({ file, sheet: 'Other', header: false })).docs.map((d) => JSON.parse(d)), [{ 'Column 1': 1 }, { 'Column 1': 2 }]);
  const job = new ImportJob({ link: await link(solo, 'target'), file, db: 'in', name: 'other', sheet: 'Other', header: false }).start();
  await job.done;
  assert.equal(await solo.client.db('in').collection('other').countDocuments(), 2);
});

test('what is not a whole Excel file is refused in plain words', async () => {
  const whole = book();
  await assert.rejects(inspectImport({ file: save(whole.subarray(0, whole.length - 40)) }), { title: /damaged/ });
  await assert.rejects(inspectImport({ file: save(zip({ 'a.txt': 'hello' })) }), { title: /isn't an Excel file/ });
  const broken = Buffer.from(whole); broken.fill(0xff, whole.indexOf('xl/worksheets/sheet1.xml') + 30, whole.indexOf('xl/worksheets/sheet1.xml') + 90);
  await assert.rejects(inspectImport({ file: save(broken) }), { title: /damaged/ });
  await assert.rejects(inspectImport({ file: save(book()), sheet: 'Other' }).then((r) => { if (r.count !== 1) throw new Error('wrong count'); throw Object.assign(new Error(), { title: 'fine' }); }), { title: 'fine' });
});

test('XML is read the same way in pieces of any size', async () => {
  const text = '<a x="1 > 0" y=\'&#65;\'><!-- <b> --><![CDATA[<&]]>&amp;&#x42;<n:c/></a>';
  const read = (size) => { const out = []; let words = ''; const flush = () => { if (words) out.push(words); words = ''; }; const xml = new Xml({ open: (t, a) => { flush(); out.push([t, a]); }, text: (t) => { words += t; }, close: (t) => { flush(); out.push(`/${t}`); } }); for (let i = 0; i < text.length; i += size) xml.push(text.slice(i, i + size)); return out; };
  for (const size of [1, 2, 3, 7, 500]) assert.deepEqual(read(size), [['a', { x: '1 > 0', y: 'A' }], '<&&B', ['c', {}], '/c', '/a'], `pieces of ${size}`);
});

test('dates and times, the way Excel counts them', () => {
  assert.deepEqual(['yyyy-mm-dd', 'h:mm', '0.00', 'General', '[h]:mm', '"day" 0', '[Red]0', 'mmm yy', '#,##0 "USD"'].map(kindOfFormat), ['date', 'time', null, null, null, null, null, 'date', null]);
  assert.deepEqual([[1, 'date'], [59, 'date'], [60, 'date'], [61, 'date'], [0.5, 'time'], [-1, 'date'], [43_831.25, 'date']].map(([v, k]) => moment(v, k)), ['1900-01-01', '1900-02-28', null, '1900-03-01', '12:00:00', null, '2020-01-01T06:00:00Z']);
  assert.equal(moment(0, 'date', true), '1904-01-01');
});

test('a large sheet is read in pieces', async () => {
  const rows = Array.from({ length: 50_000 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c><c r="AB${i + 1}" t="inlineStr"><is><t>row ${i}</t></is></c></row>`).join('');
  const opened = await openWorkbook(save(book({ 'xl/worksheets/sheet1.xml': sheet(rows) })));
  let count = 0; let last;
  for await (const r of sheetRows(opened)) { count++; last = r; }
  assert.deepEqual([count, last.line, last.cells.length, last.cells[27]], [50_000, 50_000, 28, 'row 49999']);
});
