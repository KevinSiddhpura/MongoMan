// Saves collections as files. Every export goes into a new folder, so nothing that exists is ever overwritten.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { BSON } from 'mongodb';
import { decode } from '../shared/bson.js';
import { Problem, scrub } from '../shared/connection.js';
import { nsOf } from '../shared/inventory.js';

const FORMATS = { json: 'json', jsonl: 'jsonl', csv: 'csv', bson: 'bson' };
const MAX_COLUMNS = 5000;
export const defaultFolder = () => path.join(os.homedir(), 'Downloads');

const isDocument = (v) => v instanceof Map || (v !== null && typeof v === 'object' && !Array.isArray(v) && !v._bsontype && !(v instanceof Date) && !(v instanceof RegExp) && !ArrayBuffer.isView(v));
const entriesOf = (v) => (v instanceof Map ? [...v] : Object.entries(v));

/** MongoDB Extended JSON. Unlike EJSON.stringify it keeps field order and never rounds a large integer. */
export function toJson(value, exact = false) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => toJson(v, exact)).join(',')}]`;
  if (isDocument(value)) return `{${entriesOf(value).map(([k, v]) => `${JSON.stringify(k)}:${toJson(v, exact)}`).join(',')}}`;
  const unsafe = value._bsontype === 'Long' && !Number.isSafeInteger(Number(value.toString()));
  return BSON.EJSON.stringify({ v: value }, { relaxed: !exact && !unsafe }).slice(5, -1);
}

/** Nested fields become columns like address.city. Lists stay in one cell as JSON. */
function flatten(doc, prefix = '', out = new Map()) {
  for (const [key, value] of entriesOf(doc)) {
    if (isDocument(value) && entriesOf(value).length) flatten(value, `${prefix}${key}.`, out);
    else out.set(prefix + key, value);
  }
  return out;
}

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text;
  if (typeof value === 'string') {
    // Spreadsheets run text that starts like a formula. A leading apostrophe makes them show it instead.
    text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  } else if (typeof value === 'boolean') text = String(value);
  else if (value instanceof Date) text = Number.isNaN(value.getTime()) ? '' : value.toISOString();
  else if (['Int32', 'Double', 'Long', 'Decimal128', 'ObjectId'].includes(value._bsontype)) text = value.toString();
  else text = toJson(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A name that is safe as a file on Windows, macOS and Linux, and unique within its folder. */
export function safeName(name, taken) {
  let base = name.replace(/[<>:"/\\|?*%\x00-\x1f]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).replace(/[. ]$/, (c) => (c === '.' ? '%2E' : '%20'));
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) base = `_${base}`;
  if (base.length > 150) base = base.slice(0, 150);
  let result = base;
  for (let i = 2; taken.has(result.toLowerCase()); i++) result = `${base} (${i})`;
  taken.add(result.toLowerCase());
  return result;
}

function parseFilter(text) {
  if (!text?.trim()) return {};
  try {
    const filter = BSON.EJSON.parse(text, { relaxed: false });
    if (!isDocument(filter)) throw new Error();
    return filter;
  } catch {
    throw new Problem('That filter isn\'t valid', 'It must be JSON with quotes around every name, for example {"city": "Pune"}.', 'Fix the filter, or leave it empty to export everything.');
  }
}

class Cancelled extends Error {}

export class ExportJob {
  /** `find` makes the cursor for what was searched for in Explore. Without it, `filter` and `limit` decide. */
  constructor({ link, items, find = null, format, folder, gzip = false, exact = false, filter = '', limit = 0 }) {
    if (!Object.hasOwn(FORMATS, format)) throw new Problem('Choose a file format');
    if (!items.length) throw new Problem('Nothing is selected', '', 'Choose at least one collection.');
    if (filter.trim() && items.length > 1) throw new Problem('A filter works on one collection at a time', '', 'Select a single collection, or clear the filter.');
    const parent = path.resolve(folder?.trim() || defaultFolder());
    if (folder?.trim() && !path.isAbsolute(folder.trim())) throw new Problem('Use the full path of the folder', `"${folder}" is only part of a path.`, 'For example C:\\Users\\you\\Documents.');
    if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) throw new Problem('That folder doesn\'t exist', parent, 'Create it first, or choose another one.');
    this.options = { gzip, exact, filter: parseFilter(filter), limit: Math.max(0, Math.floor(Number(limit) || 0)) };
    if (find && format === 'bson') throw new Problem('A search can\'t be saved as BSON', '', 'Choose CSV, JSON or JSON Lines.');
    this.link = link;
    this.find = find;
    this.abort = new AbortController();
    const time = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `MongoMan export ${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}.${pad(time.getMinutes())}.${pad(time.getSeconds())}`;
    try {
      let folderPath = path.join(parent, name);
      for (let i = 2; fs.existsSync(folderPath); i++) folderPath = path.join(parent, `${name} (${i})`);
      fs.mkdirSync(folderPath);
      this.folder = folderPath;
    } catch (err) { throw new Problem('That folder can\'t be written to', err.message, 'Choose another folder, such as Documents.'); }
    this.state = {
      kind: 'export', status: 'running', format, folder: this.folder, startedAt: Date.now(), error: null,
      items: items.map((c) => ({ ns: nsOf(c), type: c.type, total: find ? null : this.options.limit && c.count != null ? Math.min(c.count, this.options.limit) : c.count, done: 0, bytes: 0, phase: 'waiting', file: null, note: null, error: null })),
    };
    this.items = items;
  }

  start() { this.done = this.run(); return this; }
  cancel() { this.abort.abort(); }
  get running() { return this.state.status === 'running'; }

  async run() {
    const folders = new Map();
    const dbNames = new Set();
    for (const [i, item] of this.items.entries()) {
      const row = this.state.items[i];
      if (this.abort.signal.aborted) { row.phase = 'cancelled'; continue; }
      if (!folders.has(item.db)) folders.set(item.db, { dir: path.join(this.folder, safeName(item.db, dbNames)), taken: new Set() });
      const { dir, taken } = folders.get(item.db);
      try {
        row.phase = 'running';
        fs.mkdirSync(dir, { recursive: true });
        await this.one(item, row, dir, safeName(item.name, taken));
        row.phase = 'done';
      } catch (err) {
        const stopped = err instanceof Cancelled || this.abort.signal.aborted;
        row.phase = stopped ? 'cancelled' : 'failed';
        if (!stopped) row.error = scrub(err.title ? `${err.title}. ${err.detail}` : err.code === 'ENOSPC' ? 'The disk is full.' : err.message, this.link.uri);
      }
    }
    this.state.finishedAt = Date.now();
    this.state.status = this.abort.signal.aborted ? 'cancelled' : this.state.items.some((r) => r.phase === 'failed') ? 'failed' : 'done';
  }

  cursor(item) {
    if (this.find) return this.find(this.link.client.db(item.db).collection(item.name, { readConcern: { level: 'local' } }));
    const { filter, limit } = this.options;
    const cursor = this.link.client.db(item.db).collection(item.name).find(filter, { raw: true });
    return limit ? cursor.limit(limit) : cursor;
  }

  async* documents(item) {
    const cursor = this.cursor(item);
    try {
      for await (const raw of cursor) {
        if (this.abort.signal.aborted) throw new Cancelled();
        yield raw;
      }
    } finally { await cursor.close().catch(() => {}); }
  }

  /** Written under a temporary name first, so a half finished file never looks complete. */
  async write(file, source, row) {
    const temp = `${file}.partial`;
    const count = new Transform({ transform(chunk, _, next) { row.bytes += chunk.length; next(null, chunk); } });
    try {
      await pipeline([source, ...(this.options.gzip ? [createGzip()] : []), count, fs.createWriteStream(temp, { flags: 'wx' })]);
      fs.renameSync(temp, file);
    } catch (err) { fs.rmSync(temp, { force: true }); throw err; }
  }

  async one(item, row, dir, name) {
    const { format } = this.state;
    const { gzip, exact } = this.options;
    const self = this;
    const file = path.join(dir, `${name}.${FORMATS[format]}${gzip ? '.gz' : ''}`);
    row.file = path.relative(this.folder, file);

    if (format === 'bson') {
      if (item.type === 'timeseries') throw new Problem('Time-series collections can\'t be saved as a backup', 'mongorestore needs MongoDB\'s own tool for these', 'Choose JSON instead.');
      const metadata = { options: item.options, indexes: item.type === 'view' ? [] : [new Map([['v', 2], ['key', { _id: 1 }], ['name', '_id_']]), ...item.indexes], collectionName: item.name, type: item.type };
      const metaFile = path.join(dir, `${name}.metadata.json${gzip ? '.gz' : ''}`);
      await this.write(metaFile, [Buffer.from(toJson(metadata, true))], row);
      if (item.type === 'view') { row.file = path.relative(this.folder, metaFile); return; }
      return this.write(file, async function* bson() {
        for await (const raw of self.documents(item)) { row.done++; yield Buffer.from(raw); }
      }, row);
    }

    if (format === 'csv') {
      const columns = new Set(this.find ? [] : ['_id']); // The steps of an aggregation can leave _id out.
      row.phase = 'reading';
      for await (const raw of this.documents(item)) {
        for (const key of flatten(decode(raw).doc).keys()) columns.add(key);
        if (columns.size > MAX_COLUMNS) throw new Problem('Too many different fields for a table', `More than ${MAX_COLUMNS} columns would be needed.`, 'Choose JSON instead.');
      }
      row.phase = 'running';
      const names = [...columns];
      let missed = 0;
      await this.write(file, async function* csv() {
        yield `\ufeff${names.map(csvCell).join(',')}\r\n`; // the mark makes Excel read accents correctly
        for await (const raw of self.documents(item)) {
          const flat = flatten(decode(raw).doc);
          for (const key of flat.keys()) if (!columns.has(key)) missed++;
          row.done++;
          yield `${names.map((n) => csvCell(flat.get(n))).join(',')}\r\n`;
        }
      }, row);
      if (missed) row.note = `${missed} values were left out because new fields appeared during the export. Export again to include them.`;
      return undefined;
    }

    return this.write(file, async function* json() {
      if (format === 'json') yield '[';
      for await (const raw of self.documents(item)) {
        const text = toJson(decode(raw).doc, exact);
        yield format === 'jsonl' ? `${text}\n` : `${row.done ? ',' : ''}\n${text}`;
        row.done++;
      }
      if (format === 'json') yield '\n]\n';
    }, row);
  }

  view() { return this.state; }
}
