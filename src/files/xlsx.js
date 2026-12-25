// Reads the rows of an Excel workbook (.xlsx or .xlsm). That's a zip file with XML inside, and only the parts
// that hold values are read. Formulas count as the value Excel saved for them.
import fs from 'node:fs';
import path from 'node:path';
import { createInflateRaw } from 'node:zlib';
import { Problem } from '../shared/connection.js';

const LONGEST = 64 * 1024 * 1024; // Characters in one piece of XML. No real one comes close.
const TEXTS = 512 * 1024 * 1024; // Characters of text that a workbook keeps apart, because all of it is held in memory.
const DAY = 86_400_000;
const damaged = (detail) => new Problem('That Excel file is damaged or incomplete', detail, 'Open it in Excel, save it again, then try once more.');

// ---------- the zip file ----------
/** Where each part of the zip file is. The list of them is at the end. */
function partsOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const tail = Buffer.alloc(Math.min(size, 65_557));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    if (end < 0 || end + 22 > tail.length) throw damaged('Its last part is missing.');
    const [length, start] = [tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)];
    if (start + length > size) throw damaged('Its list of contents is wrong.');
    const list = Buffer.alloc(length);
    fs.readSync(fd, list, 0, length, start);
    const parts = new Map();
    for (let at = 0; at + 46 <= length && list.readUInt32LE(at) === 0x02014b50;) {
      const [name, extra, note] = [list.readUInt16LE(at + 28), list.readUInt16LE(at + 30), list.readUInt16LE(at + 32)];
      parts.set(list.toString('utf8', at + 46, at + 46 + name).replaceAll('\\', '/'), { method: list.readUInt16LE(at + 10), length: list.readUInt32LE(at + 20), at: list.readUInt32LE(at + 42) });
      at += 46 + name + extra + note;
    }
    return parts;
  } finally { fs.closeSync(fd); }
}

/** The text of one part, in pieces. `onRead` gets how much of it has been read, from 0 to 1. */
async function* textOf(file, part, onRead) {
  if (![0, 8].includes(part.method)) throw damaged('It\'s packed in a way that can\'t be read.');
  const head = Buffer.alloc(30);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 30, part.at); } finally { fs.closeSync(fd); }
  if (head.readUInt32LE(0) !== 0x04034b50) throw damaged('Its list of contents is wrong.');
  if (!part.length) return;
  const start = part.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const input = fs.createReadStream(file, { start, end: start + part.length - 1 });
  const stream = part.method ? input.pipe(createInflateRaw()) : input;
  if (part.method) input.on('error', (err) => stream.destroy(err));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for await (const chunk of stream) { onRead?.(input.bytesRead / part.length); yield decoder.decode(chunk, { stream: true }); }
    yield decoder.decode();
  } catch (err) { throw err instanceof Problem ? err : damaged('Part of it can\'t be unpacked.'); } finally { stream.destroy(); input.destroy(); }
}

// ---------- XML ----------
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const letter = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
const unescape = (text) => (text.includes('&') ? text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name) => (name[0] !== '#' ? NAMED[name] ?? all : letter(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))))) : text);
/** Excel writes characters that XML doesn't allow, such as a line feed, as _x000A_. */
const plain = (text) => (text.includes('_x') ? text.replace(/_x([\da-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : text);
const short = (name) => name.slice(name.indexOf(':') + 1);
function attributes(text) {
  const out = {};
  for (const [, name, a, b] of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[short(name)] = unescape(a ?? b);
  return out;
}
/** Goes through XML that arrives in pieces of any size. `on` has open(name, attributes), text(text) and close(name). */
export class Xml {
  rest = '';
  constructor(on) { this.on = on; }
  push(more) {
    const text = this.rest + more;
    let at = 0;
    for (;;) {
      const open = text.indexOf('<', at);
      if (open < 0) break;
      if (open > at) this.on.text?.(unescape(text.slice(at, open)));
      at = open;
      const until = (mark, from) => { const i = text.indexOf(mark, from); return i < 0 ? -1 : i + mark.length; };
      let end;
      if (text.startsWith('<!--', open)) end = until('-->', open + 4);
      else if (text.startsWith('<![CDATA[', open)) { end = until(']]>', open + 9); if (end > 0) this.on.text?.(text.slice(open + 9, end - 3)); }
      else if (open + 9 > text.length && '<![CDATA['.startsWith(text.slice(open))) break;
      else {
        // A > can also be inside quotes.
        end = open + 1;
        for (let quote = ''; end < text.length; end++) { const c = text[end]; if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === '\'') quote = c; else if (c === '>') break; }
        end = end < text.length ? end + 1 : -1;
        if (end > 0 && !/[?!]/.test(text[open + 1])) {
          if (text[open + 1] === '/') this.on.close?.(short(text.slice(open + 2, end - 1).trim()));
          else {
            const alone = text[end - 2] === '/';
            const inside = text.slice(open + 1, alone ? end - 2 : end - 1);
            const gap = inside.search(/\s/);
            const name = short(gap < 0 ? inside : inside.slice(0, gap));
            this.on.open?.(name, gap < 0 ? {} : attributes(inside.slice(gap)));
            if (alone) this.on.close?.(name);
          }
        }
      }
      if (end < 0) break;
      at = end;
    }
    // Text before the next tag waits, because something like &amp; may be cut in two.
    this.rest = text.slice(at);
    if (this.rest.length > LONGEST) throw damaged('One of its parts never ends.');
  }
}
async function parse(file, part, on, onRead) { const xml = new Xml(on); for await (const text of textOf(file, part, onRead)) xml.push(text); }

// ---------- the workbook ----------
/** Whether a number format shows a day or a time. What's in quotes, in brackets or behind a \ is only decoration. */
export function kindOfFormat(code) {
  if (/\[(h+|m+|s+)\]/i.test(code)) return null; // A length of time, such as 30 hours, isn't a moment.
  const bare = code.split(';')[0].replace(/"[^"]*"|\[[^\]]*\]|\\.|_.|\*./g, '');
  if (/general/i.test(bare) || !/[ymdhs]/i.test(bare)) return null;
  return /[yd]/i.test(bare) || !/[hs]/i.test(bare) ? 'date' : 'time';
}
const BUILT_IN = (id) => ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? 'date' : (id >= 18 && id <= 21) ? 'time' : null);

const two = (n) => String(n).padStart(2, '0');
/** Excel counts days, and the part behind the comma is the time. Anything that can't be a date stays a number. */
export function moment(value, kind, since1904) {
  if (kind === 'time' && value >= 0 && value < 1) { const s = Math.round(value * 86_400) % 86_400; return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; }
  const days = since1904 ? value + 1462 : value;
  // Excel believes 29 February 1900 existed, so everything before it is one day off.
  if (!(days >= 1 && days < 2_958_466) || Math.floor(days) === 60) return null;
  const at = new Date(Date.UTC(1899, 11, days < 60 ? 31 : 30) + Math.round(days * DAY)).toISOString();
  return at.endsWith('T00:00:00.000Z') ? at.slice(0, 10) : at.replace('.000Z', 'Z');
}

const linked = (from, to) => (to.startsWith('/') ? to.slice(1) : path.posix.join(path.posix.dirname(from), to));
async function links(file, parts, name) {
  const part = parts.get(path.posix.join(path.posix.dirname(name), '_rels', `${path.posix.basename(name)}.rels`));
  const list = [];
  if (part) await parse(file, part, { open: (tag, a) => { if (tag === 'Relationship' && a.Target) list.push({ id: a.Id, type: String(a.Type).split('/').pop(), to: linked(name, a.Target) }); } });
  return list;
}

/** The sheets of a workbook, and what's needed to read them. */
export async function openWorkbook(file) {
  const parts = partsOf(file);
  const root = (await links(file, parts, '')).find((l) => l.type === 'officeDocument')?.to ?? 'xl/workbook.xml';
  if (!parts.has(root) || !/xl\//.test(root)) throw new Problem('That zip file isn\'t an Excel file', '', 'Unzip it first, then choose the CSV, JSON or Excel file inside.');
  const book = { file, parts, sheets: [], since1904: false, kinds: [], texts: [] };
  const related = await links(file, parts, root);
  const all = [];
  await parse(file, parts.get(root), { open: (tag, a) => {
    if (tag === 'workbookPr') book.since1904 = /^(1|true)$/i.test(a.date1904 ?? '');
    if (tag === 'sheet') all.push({ name: a.name, hidden: Boolean(a.state) && a.state !== 'visible', part: parts.get(related.find((l) => l.id === a.id && l.type === 'worksheet')?.to) });
  } });
  const usable = all.filter((s) => s.part);
  book.sheets = usable.some((s) => !s.hidden) ? usable.filter((s) => !s.hidden) : usable;
  if (!book.sheets.length) throw new Problem('That Excel file has no sheets with cells', '', 'Choose another file.');

  const part = (type) => parts.get(related.find((l) => l.type === type)?.to);
  if (part('styles')) {
    const formats = new Map();
    let inside = false;
    await parse(file, part('styles'), {
      open: (tag, a) => {
        if (tag === 'numFmt') formats.set(Number(a.numFmtId), kindOfFormat(a.formatCode ?? ''));
        else if (tag === 'cellXfs') inside = true;
        else if (tag === 'xf' && inside) { const id = Number(a.numFmtId ?? 0); book.kinds.push(formats.has(id) ? formats.get(id) : BUILT_IN(id)); }
      },
      close: (tag) => { if (tag === 'cellXfs') inside = false; },
    });
  }
  if (part('sharedStrings')) {
    let text = null; let size = 0; let reading = false; let sound = false; // How a word sounds, in Japanese, isn't part of it.
    await parse(file, part('sharedStrings'), {
      open: (tag) => { if (tag === 'si') text = ''; else if (tag === 't') reading = !sound; else if (tag === 'rPh') sound = true; },
      text: (t) => { if (reading && text !== null) text += t; },
      close: (tag) => {
        if (tag === 't') reading = false;
        else if (tag === 'rPh') sound = false;
        else if (tag === 'si') { size += text.length; if (size > TEXTS) throw new Problem('That Excel file is too large to read', 'It holds more text than fits in memory.', 'Save the sheet as "CSV UTF-8" and import that. There\'s no limit for those.'); book.texts.push(plain(text)); text = null; }
      },
    });
  }
  return book;
}

/** Which column "BC12" is in, counting from 0. */
function columnOf(place) {
  let n = 0;
  for (const c of place) { const v = c.charCodeAt(0) - 64; if (v < 1 || v > 26) break; n = n * 26 + v; }
  return n - 1;
}

/** Every row with something in it, as { line, cells, texts }. `texts` says which cells hold text, so "007" isn't taken for a number. */
export async function* sheetRows(book, name, onRead) {
  const sheet = book.sheets.find((s) => s.name === name) ?? book.sheets[0];
  let rows = [];
  let row = null; let cell = null; let reading = false; let sound = false; let line = 0;
  const value = ({ type, style, text }) => {
    if (type === 's') return [book.texts[Number(text)] ?? '', true];
    if (type === 'inlineStr' || type === 'str') return [plain(text), true];
    if (type === 'b') return [text.trim() === '1' ? 'true' : 'false', false];
    if (type === 'e') return [text, true];
    if (type === 'd') return [/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(text) ? `${text}Z` : text, false];
    const n = Number(text);
    if (!text.trim() || !Number.isFinite(n)) return [text.trim(), false];
    // The way Excel shows it, without the tiny errors that computers make, such as 0.30000000000000004.
    return [(book.kinds[style] && moment(n, book.kinds[style], book.since1904)) || String(Number.isInteger(n) ? n : Number(n.toPrecision(15))), false];
  };
  const xml = new Xml({
    open: (tag, a) => {
      if (tag === 'row') { line = Number(a.r) || line + 1; row = { line, cells: [], texts: [] }; }
      else if (tag === 'c' && row) { const at = a.r ? columnOf(a.r) : row.cells.length; cell = { at: at >= 0 && at < 16_384 ? at : row.cells.length, type: a.t ?? 'n', style: Number(a.s ?? 0), text: '' }; }
      else if (tag === 'rPh') sound = true;
      else if (cell && (tag === 'v' || tag === 't')) reading = !sound;
    },
    text: (t) => { if (reading) cell.text += t; },
    close: (tag) => {
      if (tag === 'v' || tag === 't') reading = false;
      else if (tag === 'rPh') sound = false;
      else if (tag === 'c' && cell) {
        const [text, isText] = cell.text === '' ? ['', false] : value(cell);
        while (row.cells.length < cell.at) { row.cells.push(''); row.texts.push(false); }
        row.cells[cell.at] = text; row.texts[cell.at] = isText;
        cell = null;
      } else if (tag === 'row' && row) { if (row.cells.some((c) => c !== '')) rows.push(row); row = null; }
    },
  });
  for await (const text of textOf(book.file, sheet.part, onRead)) { xml.push(text); if (rows.length) { yield* rows; rows = []; } }
}
