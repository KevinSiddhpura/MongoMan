// Reads CSV, JSON and Excel files into a collection. The whole file is checked before anything is saved,
// and documents are only ever added: nothing that is already in the collection is changed.
import fs from 'node:fs';
import path from 'node:path';
import { createGunzip } from 'node:zlib';
import { Double, Int32, Long, ObjectId } from 'mongodb';
import { Task } from '../backup/backup.js';
import { encode, get, keysOf } from '../shared/bson.js';
import { validDbName } from '../move/check.js';
import { Problem } from '../shared/connection.js';
import { place, plainly } from '../explore/explore.js';
import { isObject, read, write } from '../shared/text.js';
import { openWorkbook, sheetRows } from './xlsx.js';

const TYPES = ['auto', 'text', 'number', 'boolean', 'date', 'id', 'json'];
const DELIMITERS = ['\t', ';', '|', ',']; // on a tie the first wins, because commas are common inside text
const LONGEST = 64 * 1024 * 1024; // characters in one row or document, so a missing quote can't fill the memory
const LARGEST = 16 * 1024 * 1024; // MongoDB's own limit for one document
const SAMPLE = 1000;
const SHOWN = 5;

// ---------- splitting a file into rows or documents ----------
/** Gets the text in pieces of any size, and hands back every complete row with the line it starts on. */
export class CsvRows {
  line = 1;
  start = 1;
  cells = [];
  field = '';
  mode = 'new'; // new, plain, quoted, or closed (just after a quote inside a quoted field)
  size = 0;
  quoted = false;
  afterReturn = false;

  constructor(delimiter) { this.delimiter = delimiter; }

  endField() { this.cells.push(this.field); this.field = ''; this.mode = 'new'; }
  endRow(out) {
    this.endField();
    if (this.cells.length > 1 || this.cells[0] !== '' || this.quoted) out.push({ line: this.start, cells: this.cells });
    this.cells = []; this.size = 0; this.quoted = false;
    this.line++;
    this.start = this.line;
  }

  push(text) {
    const out = [];
    for (let i = 0; i < text.length;) {
      if (this.mode === 'quoted') {
        const end = text.indexOf('"', i);
        const part = text.slice(i, end < 0 ? undefined : end);
        for (let n = part.indexOf('\n'); n >= 0; n = part.indexOf('\n', n + 1)) this.line++;
        this.field += part;
        this.size += part.length;
        if (this.size > LONGEST) throw unclosed(this.start);
        if (end < 0) break;
        this.mode = 'closed';
        i = end + 1;
        continue;
      }
      const c = text[i];
      if (this.afterReturn) { this.afterReturn = false; if (c === '\n') { i++; continue; } }
      if (c === '"' && this.mode === 'new') { this.mode = 'quoted'; this.quoted = true; i++; continue; }
      if (c === '"' && this.mode === 'closed') { this.field += '"'; this.mode = 'quoted'; i++; continue; }
      if (c === this.delimiter) { this.endField(); i++; continue; }
      if (c === '\n' || c === '\r') { this.afterReturn = c === '\r'; this.endRow(out); i++; continue; }
      let end = i + 1;
      while (end < text.length && text[end] !== this.delimiter && text[end] !== '\n' && text[end] !== '\r') end++;
      this.field += text.slice(i, end);
      this.size += end - i;
      if (this.size > LONGEST) throw new Problem('That file doesn\'t look like a table', `Line ${this.start} is extremely long.`, 'Check that it\'s a CSV file.');
      this.mode = 'plain';
      i = end;
    }
    return out;
  }

  end() {
    if (this.mode === 'quoted') throw unclosed(this.start);
    const out = [];
    if (this.cells.length || this.field || this.quoted) this.endRow(out);
    return out;
  }
}
const unclosed = (line) => new Problem('A quote is never closed', `The row on line ${line} has a " without a second one to end it.`, 'Fix that line, or save the file again from your spreadsheet.');

/** Finds each document in a JSON list, in JSON Lines, or in documents simply written one after another. */
export class JsonDocuments {
  line = 1;
  start = 1;
  parts = '';
  depth = 0;
  quote = '';
  escaped = false;
  place = 'start'; // start, list, after (the list has ended) or lines

  push(text) {
    const out = [];
    let from = 0;
    const lines = (part) => { for (let n = part.indexOf('\n'); n >= 0; n = part.indexOf('\n', n + 1)) this.line++; };
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (this.depth) {
        if (this.quote) {
          if (this.escaped) this.escaped = false;
          else if (c === '\\') this.escaped = true;
          else if (c === this.quote) this.quote = '';
        } else if (c === '"' || c === '\'') this.quote = c;
        else if (c === '{' || c === '[') this.depth++;
        else if ((c === '}' || c === ']') && --this.depth === 0) {
          const whole = this.parts + text.slice(from, i + 1);
          out.push({ line: this.start, text: whole });
          lines(whole);
          this.parts = '';
          from = i + 1;
        }
      } else if (c === '\n') { this.line++; from = i + 1; } else if (/[\s,]/.test(c)) from = i + 1;
      else if (c === '[' && this.place === 'start') { this.place = 'list'; from = i + 1; } else if (c === ']' && this.place === 'list') { this.place = 'after'; from = i + 1; } else if (c === '{' && this.place !== 'after') {
        if (this.place === 'start') this.place = 'lines';
        this.depth = 1;
        this.start = this.line;
        from = i;
      } else throw new Problem('That file can\'t be read as JSON', this.place === 'after' ? `There's more text after the end of the list, on line ${this.line}.` : `Expected a document in curly brackets on line ${this.line}, but found ${JSON.stringify(c)}.`, 'A JSON file should look like [ { "name": "Asha" }, { "name": "Ravi" } ], or have one document on each line.');
      i++;
    }
    if (this.depth) this.parts += text.slice(from);
    if (this.parts.length > LONGEST) throw new Problem('A document in that file never ends', `It starts on line ${this.start}.`, 'Check for a missing bracket or quote there.');
    return out;
  }

  end() {
    if (this.depth) throw new Problem('That file ends too early', `The document that starts on line ${this.start} isn't finished.`, 'Check for a missing bracket or quote, or download the file again.');
    if (this.place === 'list') throw new Problem('That file ends too early', 'The ] at the end of the list is missing.', 'The file may be incomplete. Download or save it again.');
    return [];
  }
}

// ---------- opening a file ----------
function stamp(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Problem('Use the full path of the file', '', 'Press "Choose a file" to find it.');
  let s;
  try { s = fs.statSync(file); } catch { /* told below */ }
  if (!s?.isFile()) throw new Problem('That file can\'t be found', file, 'It may have been moved. Choose it again.');
  if (!s.size) throw new Problem('That file is empty', file);
  return { size: s.size, changed: s.mtimeMs };
}

async function* bytes(file, zipped, onRead) {
  const input = fs.createReadStream(file, { highWaterMark: 256 * 1024 });
  const stream = zipped ? input.pipe(createGunzip()) : input;
  if (zipped) input.on('error', (err) => stream.destroy(err));
  try {
    for await (const chunk of stream) { onRead?.(input.bytesRead); yield chunk; }
  } catch (err) {
    if (String(err.code).startsWith('Z_')) throw new Problem('That compressed file is damaged or incomplete', '', 'Download or save it again.');
    if (['EACCES', 'EPERM', 'EBUSY'].includes(err.code)) throw new Problem('That file can\'t be opened', 'Another program may be using it, or you may not be allowed to read it.', 'Close it in other programs, then try again.');
    throw err;
  } finally { stream.destroy(); input.destroy(); }
}

class WrongLetters extends Error {}
/** Every row or document of a file, one at a time. */
async function* records(file, look, onRead) {
  if (look.type === 'excel') { yield* sheetRows(look.book, look.sheet, onRead && ((part) => onRead(part * look.size))); return; }
  const decoder = new TextDecoder(look.letters, { fatal: true });
  const split = look.type === 'csv' ? new CsvRows(look.delimiter) : new JsonDocuments();
  const text = (chunk) => { try { return chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode(); } catch { throw new WrongLetters(); } };
  let first = look.type === 'csv';
  const fresh = (list) => { if (!first || !list.length) return list; first = false; return /^sep=.?$/i.test(list[0].cells.join('')) ? list.slice(1) : list; }; // a hint that Excel understands
  for await (const chunk of bytes(file, look.zipped, onRead)) yield* fresh(split.push(text(chunk)));
  yield* fresh([...split.push(text()), ...split.end()]);
}

/** What kind of file it is, judged by its first part. `wanted` is the separator, and `sheet` a sheet of an Excel file. */
async function sniff(file, wanted, sheet) {
  const info = stamp(file);
  const two = Buffer.alloc(4);
  let fd;
  try { fd = fs.openSync(file, 'r'); fs.readSync(fd, two, 0, 4, 0); } catch { throw new Problem('That file can\'t be opened', file, 'Close it in other programs, then try again.'); } finally { if (fd !== undefined) fs.closeSync(fd); }
  if (two.toString('latin1') === 'PK\x03\x04') {
    const book = await openWorkbook(file);
    return { ...info, type: 'excel', book, sheet: (book.sheets.find((s) => s.name === sheet) ?? book.sheets[0]).name, name: path.basename(file).replace(/\.[^.]+$/, '') };
  }
  if (two.readUInt32BE() === 0xd0cf11e0) throw new Problem('That Excel file can\'t be opened', 'It\'s in the older .xls format, or it\'s protected with a password.', 'Open it in Excel, choose File, Save As, and pick "Excel Workbook (.xlsx)", without a password.');
  const zipped = two[0] === 0x1f && two[1] === 0x8b;
  const parts = [];
  let have = 0;
  for await (const chunk of bytes(file, zipped)) { parts.push(chunk); have += chunk.length; if (have >= 256 * 1024) break; }
  const head = Buffer.concat(parts);
  let letters = 'utf-8';
  if (head[0] === 0xff && head[1] === 0xfe) letters = 'utf-16le';
  else if (head[0] === 0xfe && head[1] === 0xff) letters = 'utf-16be';
  else try { new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true }); } catch { letters = 'windows-1252'; }
  const text = new TextDecoder(letters).decode(head, { stream: true });
  if (text.includes('\0')) throw new Problem('That isn\'t a text file', '', 'Choose a CSV or JSON file.');
  const name = path.basename(file).replace(/\.gz$/i, '');
  const type = /\.(csv|tsv)$/i.test(name) || !/^\s*[[{]/.test(text) ? 'csv' : 'json';
  if (type === 'csv' && /\.(json|jsonl|ndjson)$/i.test(name)) throw new Problem('That file can\'t be read as JSON', 'It should start with [ or {.', 'Check that it\'s the right file.');
  const hint = /^sep=(.)\r?\n/i.exec(text)?.[1];
  const delimiter = DELIMITERS.includes(wanted) ? wanted : hint ?? (type === 'csv' ? bestDelimiter(text) : ',');
  return { ...info, zipped, letters, type, delimiter, name: name.replace(/\.[^.]+$/, '') };
}
function bestDelimiter(text) {
  const score = (d) => {
    const split = new CsvRows(d);
    const rows = split.push(text.slice(0, 64 * 1024)).slice(0, 30);
    if (!rows.length) return text.split(d).length - 1;
    const width = rows[0].cells.length;
    return (width - 1) * (rows.filter((r) => r.cells.length === width).length / rows.length) ** 2;
  };
  return DELIMITERS.map((d) => [d, score(d)]).reduce((best, next) => (next[1] > best[1] ? next : best), [',', 0])[0];
}

// ---------- columns and their data types ----------
/** A column name as a field name. Dots stay, because address.city becomes a field inside address. */
const fieldName = (text, i) => text.split('.').map((p) => p.trim().replace(/^\$+/, '').replaceAll('\0', '')).filter(Boolean).join('.') || `Column ${i + 1}`;
function namesOf(cells, header) {
  const taken = new Set();
  return cells.map((cell, i) => {
    const base = header ? fieldName(cell, i) : `Column ${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    taken.add(name);
    return name;
  });
}

const HEX = /^[\da-f]{24}$/i;
const whole = (t) => { const n = BigInt(t); return n >= -(2n ** 63n) && n < 2n ** 63n; };
/** Only what is certainly a number: 007, 1,5 and 12E4 could be codes, and long decimals would be rounded. */
function certainNumber(t) {
  if (/^-?(0|[1-9]\d*)$/.test(t)) return t !== '-0' && whole(t) ? 'whole' : null;
  if (!/^-?(0|[1-9]\d*)(\.\d+)?(e[+-]\d+)?$/i.test(t) || !Number.isFinite(Number(t))) return null;
  return t.replace(/e.*$/i, '').replace(/\D/g, '').replace(/^0+/, '').length <= 15 || String(Number(t)) === t ? 'decimal' : null;
}
function toDate(t) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?\s?(Z|[+-]\d\d:?\d\d)?)?$/i.exec(t);
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', part = '', zone = 'Z'] = m;
  const day = new Date(`${y}-${mo}-${d}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.getUTCDate() !== Number(d)) return null; // such as 31 February
  const at = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${part.slice(0, 4)}${zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone.toUpperCase()}`);
  return Number.isNaN(at.getTime()) ? null : at;
}
const toJsonValue = (t) => { try { return { value: read(t) }; } catch { return null; } };

/** What a column could hold, going by every value seen so far. */
class Guess {
  seen = 0;
  decimals = false;
  big = false;
  could = new Set(['id', 'boolean', 'number', 'date', 'json']);
  /** `sure` means an Excel file says this is text, so 007 and even 42 stay as they are. */
  add(text, sure = false) {
    this.seen++;
    if (sure) for (const t of ['number', 'boolean']) this.could.delete(t);
    const t = text.trim();
    if (/[.e]/i.test(t) && /\d/.test(t)) this.decimals = true;
    else if (/^-?\d{16,}$/.test(t)) this.big = true;
    const { could } = this;
    if (could.size === 0) return;
    if (could.has('id') && !HEX.test(t)) could.delete('id');
    if (could.has('boolean') && !/^(true|false)$/i.test(t)) could.delete('boolean');
    if (could.has('number') && !certainNumber(t)) could.delete('number');
    if (could.has('date') && !toDate(t)) could.delete('date');
    if (could.has('json') && !(/^[[{]/.test(t) && toJsonValue(t))) could.delete('json');
  }
  /** Mixing decimals with whole numbers too large for a decimal would change them, so that stays text. */
  get type() {
    if (!this.seen) return 'text';
    if (this.could.has('number') && this.decimals && this.big) this.could.delete('number');
    return ['id', 'boolean', 'number', 'date', 'json'].find((t) => this.could.has(t)) ?? 'text';
  }
}

const NAMES = { number: 'a number', boolean: 'yes or no', date: 'a date', id: 'an ObjectId', json: 'a list or object' };
function convert(text, type, asDecimal) {
  const t = text.trim();
  switch (type) {
    case 'number': {
      if (!/^[+-]?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(t) || !Number.isFinite(Number(t))) return undefined;
      if (asDecimal || !/^[+-]?\d+$/.test(t)) return new Double(Number(t));
      if (!whole(t.replace(/^\+/, ''))) return undefined;
      const n = Number(t);
      return Math.abs(n) < 2 ** 31 ? new Int32(n) : Long.fromString(t.replace(/^\+/, ''));
    }
    case 'boolean': return /^(true|yes|1)$/i.test(t) ? true : /^(false|no|0)$/i.test(t) ? false : undefined;
    case 'date': return toDate(t) ?? undefined;
    case 'id': return HEX.test(t) ? new ObjectId(t) : undefined;
    case 'json': return toJsonValue(t)?.value;
    default: return /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text; // the apostrophe our own export puts there
  }
}

/** The columns as chosen on the page, checked against what the file really has. */
function columnsFor(names, chosen) {
  if (chosen && (!Array.isArray(chosen) || chosen.length !== names.length)) throw new Problem('The columns of that file have changed', '', 'Choose the file again.');
  const list = names.map((name, i) => {
    const c = chosen?.[i] ?? {};
    const type = TYPES.includes(c.type) ? c.type : 'auto';
    return { name: String(c.name ?? name).trim(), type, use: c.use !== false, guess: new Guess() };
  });
  const used = new Set();
  for (const c of list) {
    if (!c.use) continue;
    const parts = c.name.split('.');
    if (parts.some((p) => !p || p.startsWith('$') || p.includes('\0'))) throw new Problem(`"${c.name}" can't be used as a field name`, 'A name can\'t be empty, start with $, or have a dot at either end.', 'Type another name for that column.');
    if (used.has(c.name)) throw new Problem(`Two columns are called "${c.name}"`, '', 'Rename one of them, or untick it.');
    used.add(c.name);
  }
  if (!used.size) throw new Problem('No columns are ticked', '', 'Tick at least one column.');
  return list;
}

function toDocument({ line, cells, texts }, columns) {
  if (cells.length > columns.length && cells.slice(columns.length).some((c) => c !== '')) throw new Problem(`Line ${line} has more values than there are columns`, `It has ${cells.length}, but the file has ${columns.length} columns.`, texts ? 'Give that column a name in the first row, or empty the cells next to the table.' : 'A value that contains the separator has to be in quotes. Fix that line, or save the file again from your spreadsheet.');
  const doc = new Map();
  columns.forEach((c, i) => {
    const text = cells[i] ?? '';
    if (!c.use || text === '') return; // an empty cell means the document doesn't have that field
    const type = c.type === 'auto' ? c.guess.type : c.type;
    const value = convert(text, type, c.guess.decimals && !c.guess.big);
    if (value === undefined) throw new Problem(`Line ${line}: "${text.length > 60 ? `${text.slice(0, 60)}…` : text}" isn't ${NAMES[type]}`, `It's in the column "${c.name}".${type === 'date' ? ' Dates have to look like 2026-12-24 or 2026-12-24T18:30:00Z.' : ''}`, 'Choose Automatic or Text for that column, or fix the value in the file.');
    let at = doc;
    const parts = c.name.split('.');
    parts.forEach((p, n) => {
      const clash = () => new Problem(`Line ${line} fills both "${parts.slice(0, n + 1).join('.')}" and a field inside it`, `The column "${c.name}" doesn't fit next to the others.`, 'Rename or untick one of those columns.');
      if (n === parts.length - 1) { if (at.has(p)) throw clash(); at.set(p, value); return; }
      if (!at.has(p)) at.set(p, new Map());
      at = at.get(p);
      if (!(at instanceof Map)) throw clash();
    });
  });
  return doc;
}

const lineIn = (line, err) => { const m = /\(line (\d+)\)/.exec(err.detail ?? ''); return m ? line + Number(m[1]) - 1 : line; };
function readDocument({ line, text }) {
  try { return read(text); } catch (err) {
    if (!(err instanceof Problem)) throw err;
    throw new Problem(`Line ${lineIn(line, err)} can't be read`, String(err.detail).replace(/ \(line \d+\)/, ''), err.fix);
  }
}
/** The bytes of a finished document. Everything MongoDB would refuse is caught here, before anything is saved. */
function check(doc, line) {
  const at = `Line ${line}`;
  if (!isObject(doc)) throw new Problem(`${at} isn't a document`, 'Every document must be in curly brackets.', 'For example: { "name": "Asha" }');
  const bad = keysOf(doc).find((k) => k.startsWith('$'));
  if (bad) throw new Problem(`${at} has a field called "${bad}"`, 'A field name can\'t start with $.', 'Rename that field in the file.');
  const id = get(doc, '_id');
  if (Array.isArray(id) || id?._bsontype === 'BSONRegExp' || id instanceof RegExp) throw new Problem(`${at} has an _id that MongoDB doesn't allow`, 'It can\'t be a list or a pattern.', 'Change it in the file, or leave _id out so a new one is made.');
  let size;
  try { size = encode(doc).length; } catch (err) { throw new Problem(`${at} can't be saved`, err.message, 'Fix that document in the file.'); }
  if (size > LARGEST - 1024) throw new Problem(`${at} is too large`, 'MongoDB allows at most 16 MB for one document.', 'Split it up, or leave it out.');
  return size;
}

/** Looks at the start of a file: its columns, what they seem to hold, and how the first documents will look. */
export async function inspectImport({ file, header = true, delimiter, columns, sheet }) {
  const look = await sniff(file, delimiter, sheet);
  const rows = [];
  let more = false;
  const collect = async () => {
    rows.length = 0;
    let size = 0;
    for await (const r of records(file, look)) {
      if (rows.length > SAMPLE || size > 4e6) { more = true; break; }
      rows.push(r);
      size += r.text?.length ?? r.cells.reduce((n, c) => n + c.length, 0);
    }
  };
  try { await collect(); } catch (err) { if (!(err instanceof WrongLetters) || look.type !== 'csv') throw lettersProblem(err); look.letters = 'windows-1252'; await collect(); }
  const { name, size, type, letters } = look;
  const result = { file, name, size, type, delimiter: look.delimiter, sheet: look.sheet, sheets: look.book?.sheets.map((s) => s.name), oldLetters: letters === 'windows-1252' };
  if (type === 'json') {
    if (!rows.length) throw nothing();
    const docs = rows.slice(0, SHOWN).map((r) => { const doc = readDocument(r); check(doc, r.line); return write(doc); });
    return { ...result, count: more ? null : rows.length, docs };
  }
  if (!rows.length) throw nothing();
  const first = header ? rows.shift() : rows[0];
  if (!rows.length) throw nothing();
  const names = namesOf(first.cells, header);
  let list;
  let error = null;
  let docs = [];
  // A bad name or type is shown next to the columns, so it can be put right there.
  try {
    list = columnsFor(names, columns);
    learn(rows, list);
    docs = rows.slice(0, SHOWN).map((r) => write(toDocument(r, list)));
    for (const r of rows) toDocument(r, list);
  } catch (err) { if (!(err instanceof Problem)) throw err; error = { title: err.title, detail: err.detail, fix: err.fix }; }
  if (!list) { list = columnsFor(names); learn(rows, list); }
  return { ...result, count: more ? null : rows.length, docs, error, columns: list.map((c, i) => ({ name: names[i], guess: c.guess.type, example: rows.find((r) => r.cells[i])?.cells[i].slice(0, 80) ?? '' })) };
}
const learnRow = (r, columns) => columns.forEach((c, i) => { if (r.cells[i]) c.guess.add(r.cells[i], r.texts?.[i]); });
const learn = (rows, columns) => { for (const r of rows) learnRow(r, columns); };
const nothing = () => new Problem('There are no documents in that file', '', 'Check that it\'s the right file.');
const lettersProblem = (err) => (err instanceof WrongLetters ? new Problem('Some letters in that file can\'t be read', 'It isn\'t saved as UTF-8, or it\'s damaged.', 'Open it in a text editor and save it with the encoding UTF-8.') : err);

// ---------- the import itself ----------
export class ImportJob extends Task {
  failure = 'The import didn\'t finish';

  constructor({ link, file, db, name, header = true, delimiter, columns, sheet }) {
    super();
    if (!link.info.writable) throw new Problem('This server is read-only', '', 'Connect to the primary.');
    if (!validDbName(db)) throw new Problem(db ? `"${db}" can't be used as a database name` : 'Give the database a name', '', 'Use letters, numbers, - and _, without spaces.');
    if (typeof name !== 'string' || !name.trim()) throw new Problem('Give the collection a name');
    if (name.includes('$')) throw new Problem('A collection\'s name can\'t contain $', '', 'Pick another name.');
    place(db, name);
    this.before = stamp(file);
    Object.assign(this, { link, file, db, name, header, delimiter, columns, sheet });
    this.state = {
      kind: 'import', status: 'running', file, folder: path.dirname(file), startedAt: Date.now(), error: null, left: [], db, name,
      report: { made: false, same: 0, refused: 0, reason: null },
      items: [{ ns: `${db}.${name}`, type: 'collection', total: null, checked: 0, read: 0, done: 0, bytes: 0, phase: 'reading', file: path.basename(file), note: null, error: null }],
    };
  }

  unchanged() {
    const now = stamp(this.file);
    if (now.size !== this.before.size || now.changed !== this.before.changed) throw new Problem('The file changed while it was being read', '', 'Wait until nothing is writing to it, then import it again.');
  }

  /** Reads everything once without saving it, to learn the data types and find mistakes. */
  async examine() {
    const [row] = this.state.items;
    const { look } = this;
    const table = look.type !== 'json';
    const onRead = (n) => { row.read = Math.min(99, Math.floor((n / look.size) * 100)); };
    row.checked = 0;
    this.list = null;
    if (table) {
      // The types have to be settled by every value first. Only then can each row be tried.
      for await (const r of records(this.file, look, (n) => onRead(n / 2))) {
        this.check();
        if (!this.list) { this.list = columnsFor(namesOf(r.cells, this.header), this.columns); if (this.header) continue; }
        learnRow(r, this.list);
      }
    }
    for await (const { doc, line } of this.documents(table ? (n) => onRead((look.size + n) / 2) : onRead)) { check(doc, line); row.checked++; }
    if (!row.checked) throw nothing();
    row.total = row.checked;
  }

  async* documents(onRead) {
    const table = this.look.type !== 'json';
    let skip = table && this.header;
    for await (const r of records(this.file, this.look, onRead)) {
      this.check();
      if (skip) { skip = false; continue; }
      yield { line: r.line, doc: table ? toDocument(r, this.list) : readDocument(r) };
    }
  }

  async work() {
    const { state } = this;
    const [row] = state.items;
    const db = this.link.client.db(this.db);
    const [found] = await plainly(() => db.listCollections({ name: this.name }).toArray());
    if (found?.type === 'view') throw new Problem('This is a view, so nothing can be added to it', '', 'Pick a collection.');
    this.look = await sniff(this.file, this.delimiter, this.sheet);
    try { await this.examine(); } catch (err) {
      if (!(err instanceof WrongLetters) || this.look.type !== 'csv') throw lettersProblem(err);
      this.look.letters = 'windows-1252';
      await this.examine();
    }
    this.unchanged();
    this.check();
    row.phase = 'running';
    if (!found) {
      try { await db.command({ create: this.name }); state.report.made = true; } catch (err) { if (err.code !== 48) await plainly(() => { throw err; }); }
    }
    try {
      let batch = [];
      let size = 0;
      const flush = async () => { if (batch.length) await this.save(db, batch); batch = []; size = 0; };
      for await (const { doc, line } of this.documents()) {
        const full = keysOf(doc).includes('_id') ? doc : new Map([['_id', new ObjectId()], ...keysOf(doc).map((k) => [k, get(doc, k)])]);
        const bytes = check(full, line);
        if (batch.length && size + bytes > 12e6) await flush();
        batch.push(full);
        size += bytes;
        row.bytes += bytes;
        if (batch.length >= 1000) await flush();
      }
      await flush();
      this.unchanged();
    } catch (err) {
      // A collection this import made a moment ago holds nothing else, unless someone else added to it.
      const added = row.done;
      if (state.report.made && await db.collection(this.name).countDocuments({}, { maxTimeMS: 20_000 }).catch(() => -1) === added && await db.dropCollection(this.name).catch(() => false)) { row.done = 0; state.report.undone = true; }
      throw err;
    }
    row.phase = 'done';
  }

  async save(db, documents) {
    const [row] = this.state.items;
    const { report } = this.state;
    const res = await plainly(() => db.command({ insert: this.name, documents, ordered: false, writeConcern: { w: 'majority', wtimeout: 30_000 } }));
    row.done += res.n;
    for (const e of res.writeErrors ?? []) {
      if (e.code === 11000) report.same++;
      else { report.refused++; report.reason ??= e.code === 121 ? 'They don\'t follow the rules set for this collection.' : e.errmsg; }
    }
  }
}
