// One-file backups in mongodump's archive format, so the official mongorestore tool can read them too:
//   mongorestore --gzip --archive="file"
// A locked one is the same file, encrypted. See lock.js.
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { BSON, Long } from 'mongodb';
import { BACKUPS } from '../paths.js';
import { decode, encode, pack } from '../shared/bson.js';
import { validDbName } from '../move/check.js';
import { Problem, scrub } from '../shared/connection.js';
import { applyValidator, buildIndexes, createOptions } from '../move/copy.js';
import { safeName, toJson } from '../files/export.js';
import { nsOf } from '../shared/inventory.js';
import { checkPassword, headOf, isLocked, locker, unlocker } from './lock.js';

const MAGIC = 0x8199e26d;
const END = Buffer.from([0xff, 0xff, 0xff, 0xff]);
export const EXTENSION = '.archive.gz';
const LOCKED = `${EXTENSION}.locked`;
export const isBackup = (name) => name.endsWith(EXTENSION) || name.endsWith(LOCKED);
const bare = (name) => name.replace(/\.archive\.gz(\.locked)?$/, '');
/** Backups, inside the MongoMan folder. */
export const backupFolder = () => BACKUPS;

// CRC-64 (ECMA), kept as two 32-bit halves because BigInt is far too slow for this.
const HIGH = new Uint32Array(256);
const LOW = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let hi = 0;
  let lo = i;
  for (let b = 0; b < 8; b++) {
    const odd = lo & 1;
    lo = (lo >>> 1) | (hi << 31);
    hi >>>= 1;
    if (odd) { lo ^= 0xd7870f42; hi ^= 0xc96c5795; }
  }
  HIGH[i] = hi;
  LOW[i] = lo;
}
export class Crc64 {
  hi = 0xffffffff;
  lo = 0xffffffff;
  update(bytes) {
    let { hi, lo } = this;
    for (let i = 0; i < bytes.length; i++) {
      const k = (lo ^ bytes[i]) & 0xff;
      lo = ((lo >>> 8) | (hi << 24)) ^ LOW[k];
      hi = (hi >>> 8) ^ HIGH[k];
    }
    this.hi = hi;
    this.lo = lo;
  }
  value() { return new Long(~this.lo | 0, ~this.hi | 0); }
}

const row = (c) => ({ ns: nsOf(c), type: c.type, total: c.type === 'view' ? null : c.count, done: 0, bytes: 0, phase: 'waiting', file: null, note: null, error: null });
class Cancelled extends Error {}

export class Task {
  abort = new AbortController();
  start() { this.done = this.run(); return this; }
  cancel() { this.abort.abort(); }
  check() { if (this.abort.signal.aborted) throw new Cancelled(); }
  get running() { return this.state.status === 'running'; }
  view() { return this.state; }
  async run() {
    try {
      await this.work();
      this.state.status = this.state.items.some((r) => r.phase === 'failed') ? 'failed' : 'done';
    } catch (err) {
      const cancelled = this.abort.signal.aborted;
      this.state.status = cancelled ? 'cancelled' : 'failed';
      if (!cancelled) {
        this.state.error = { title: err.title ?? (err.code === 'ENOSPC' ? 'The disk is full' : this.failure), detail: scrub(err.title ? err.detail : err.message, this.link?.uri), fix: err.fix ?? '' };
      }
      for (const r of this.state.items) if (['reading', 'running', 'waiting'].includes(r.phase)) r.phase = cancelled ? 'cancelled' : 'failed';
    }
    this.state.finishedAt = Date.now();
  }
}

export class BackupJob extends Task {
  failure = 'The backup didn\'t finish';

  /** With a `password`, the file is locked. */
  constructor({ link, items, label, folder, password = null }) {
    super();
    if (password !== null) checkPassword(password);
    this.password = password;
    if (!items.length) throw new Problem('There is nothing to back up');
    this.items = items.filter((c) => c.type !== 'timeseries');
    if (!this.items.length) throw new Problem('Time-series collections can\'t be backed up here', '', 'Export them as JSON instead.');
    this.link = link;
    const chosen = folder?.trim();
    if (chosen && !path.isAbsolute(chosen)) throw new Problem('Use the full path of the folder', `"${chosen}" is only part of a path.`);
    if (chosen && !fs.existsSync(chosen)) throw new Problem('That folder doesn\'t exist', chosen, 'Create it first, or choose another one.');
    this.folder = chosen || backupFolder();
    try { fs.mkdirSync(this.folder, { recursive: true }); } catch (err) { throw new Problem('That folder can\'t be written to', err.message, 'Choose another folder.'); }
    const now = new Date();
    const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '.');
    const taken = new Set(fs.readdirSync(this.folder).filter(isBackup).map((f) => bare(f).toLowerCase()));
    this.file = path.join(this.folder, `${safeName(`${label} ${stamp}`, taken)}${password === null ? EXTENSION : LOCKED}`);
    this.state = {
      kind: 'backup', status: 'running', folder: this.folder, file: this.file, locked: password !== null, startedAt: Date.now(), error: null, bytes: 0,
      left: items.filter((c) => c.type === 'timeseries').map(nsOf), items: this.items.map(row),
    };
  }

  async work() {
    const temp = `${this.file}.partial`;
    const { state } = this;
    const count = new Transform({ transform(chunk, _, next) { state.bytes += chunk.length; next(null, chunk); } });
    try {
      await pipeline(this.archive(), createGzip({ level: 4 }), ...(this.password === null ? [] : [await locker(this.password)]), count, fs.createWriteStream(temp, { flags: 'wx' }));
      this.check();
      fs.renameSync(temp, this.file);
    } catch (err) { fs.rmSync(temp, { force: true }); throw err; }
  }

  async* archive() {
    const magic = Buffer.alloc(4);
    magic.writeUInt32LE(MAGIC);
    yield magic;
    yield encode({ concurrent_collections: 1, version: '0.1', server_version: this.link.info.version, tool_version: '100.0.0' });
    for (const c of this.items) {
      const indexes = c.type === 'view' ? [] : [{ v: 2, key: { _id: 1 }, name: '_id_' }, ...c.indexes];
      const metadata = toJson({ options: c.options, indexes, collectionName: c.name, type: c.type }, true);
      yield encode({ db: c.db, collection: c.name, metadata, size: 0, type: c.type });
    }
    yield END;
    for (const [i, c] of this.items.entries()) {
      const r = this.state.items[i];
      r.phase = 'running';
      const crc = new Crc64();
      if (c.type !== 'view') {
        yield encode({ db: c.db, collection: c.name, EOF: false, CRC: Long.ZERO });
        const cursor = this.link.client.db(c.db).collection(c.name).find({}, { raw: true });
        try {
          for await (const raw of cursor) {
            this.check();
            crc.update(raw);
            r.done++;
            r.bytes += raw.length;
            yield Buffer.from(raw);
          }
        } finally { await cursor.close().catch(() => {}); }
        yield END;
      }
      yield encode({ db: c.db, collection: c.name, EOF: true, CRC: crc.value() });
      yield END;
      r.phase = 'done';
    }
  }
}

const damaged = (detail) => new Problem('This backup file is damaged or incomplete', detail, 'Try another backup.');

const needFile = (file) => { if (!path.isAbsolute(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Problem('That backup file can\'t be found', file, 'Check the path.'); };

/** Reads documents and end marks (as null) from an archive. */
class Reader {
  buffer = Buffer.alloc(0);

  static async open(file, password) {
    needFile(file);
    const reader = new Reader();
    const lock = isLocked(file) ? await unlocker(file, password) : null;
    const head = headOf(file, 2);
    reader.size = fs.statSync(file).size;
    reader.input = fs.createReadStream(file, { start: lock?.start ?? 0 });
    reader.streams = [reader.input];
    for (const next of [lock?.stream, (lock || (head[0] === 0x1f && head[1] === 0x8b)) && createGunzip()].filter(Boolean)) {
      reader.streams.at(-1).on('error', (err) => next.destroy(err)).pipe(next);
      reader.streams.push(next);
    }
    reader.chunks = reader.streams.at(-1)[Symbol.asyncIterator]();
    return reader;
  }

  /** How much of the file has been read, from 0 to 99. */
  get read() { return Math.min(99, Math.floor((this.input.bytesRead / this.size) * 100)); }

  async take(n, endAllowed = false) {
    if (this.buffer.length < n) {
      const parts = [this.buffer];
      let have = this.buffer.length;
      while (have < n) {
        const { value, done } = await this.chunks.next().catch(() => { throw damaged('It couldn\'t be read to the end.'); });
        if (done) { if (endAllowed && have === 0) return null; throw damaged('It ends too early.'); }
        parts.push(value);
        have += value.length;
      }
      this.buffer = Buffer.concat(parts);
    }
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return out;
  }

  /** The next raw document, null at an end mark, or undefined at the end of the file. */
  async next(endAllowed = false) {
    const head = await this.take(4, endAllowed);
    if (!head) return undefined;
    const size = head.readInt32LE();
    if (size === -1) return null;
    if (size < 5 || size > 64 * 1024 * 1024) throw damaged('It contains something that isn\'t a document.');
    const lead = Buffer.from(head);
    return Buffer.concat([lead, await this.take(size - 4)]);
  }

  async contents() {
    if ((await this.take(4)).readUInt32LE() !== MAGIC) throw new Problem('That isn\'t a MongoDB backup file', '', 'Choose a file made by MongoMan or by mongodump with --archive.');
    await this.next();
    const items = [];
    for (let raw = await this.next(); raw; raw = await this.next()) {
      const { db, collection, metadata, type } = BSON.deserialize(raw);
      const meta = metadata ? BSON.EJSON.parse(metadata, { relaxed: false }) : {};
      items.push({ db, name: collection, type: type || meta.type || 'collection', options: meta.options ?? {}, indexes: (meta.indexes ?? []).filter((ix) => ix.name !== '_id_' && !ix.clustered) });
    }
    return items.filter((c) => !['admin', 'config', 'local', ''].includes(c.db) && !c.name.startsWith('system.'));
  }

  close() { for (const s of this.streams) s.on('error', () => {}).destroy(); }
}

/** Null for a locked one, as long as there's no password to open it with. */
export async function inspectBackup(file, password = null) {
  needFile(file);
  if (!password && isLocked(file)) return null;
  const reader = await Reader.open(file, password);
  try { return (await reader.contents()).map(({ db, name, type }) => ({ db, name, type })); } finally { reader.close(); }
}

/** Reads a backup to its end and compares every checksum. Throws if anything is wrong with it. `watch` is told how far it is. */
export async function verifyBackup(file, password = null, watch = {}) {
  const reader = await Reader.open(file, password);
  try {
    const items = await reader.contents();
    watch.found?.(items, reader);
    const open = new Set(items.map((c) => `${c.db}.${c.name}`));
    const sums = new Map();
    for (;;) {
      const head = await reader.next(true);
      if (head === undefined) break;
      if (head === null) throw damaged('Its sections are out of order.');
      const { db, collection, EOF, CRC } = BSON.deserialize(head, { promoteLongs: false });
      const ns = `${db}.${collection}`;
      if (!sums.has(ns)) sums.set(ns, new Crc64());
      for (let raw = await reader.next(); raw; raw = await reader.next()) { sums.get(ns).update(raw); watch.read?.(ns, raw); }
      if (EOF) { if (!sums.get(ns).value().equals(CRC)) throw damaged(`The contents of ${collection} don't match its checksum.`); open.delete(ns); watch.whole?.(ns); }
    }
    if (open.size) throw damaged('Some collections are missing from it.');
  } finally { reader.close(); }
}

/** Finds out whether a backup is still whole, before somebody needs it. Nothing is changed. */
export class CheckJob extends Task {
  failure = 'The backup couldn\'t be checked';

  constructor({ file, password = null }) {
    super();
    Object.assign(this, { file, password });
    this.state = { kind: 'check', status: 'running', file, folder: path.dirname(file), startedAt: Date.now(), error: null, read: 0, left: [], items: [] };
  }

  async work() {
    const rows = new Map();
    let from;
    await verifyBackup(this.file, this.password, {
      found: (items, reader) => { from = reader; this.state.items = items.map((c) => { const r = row({ ...c, count: null }); rows.set(r.ns, r); return r; }); },
      read: (ns, raw) => {
        this.check();
        this.state.read = from.read;
        const r = rows.get(ns);
        if (r) Object.assign(r, { phase: 'running', done: r.done + 1, bytes: r.bytes + raw.length });
      },
      whole: (ns) => { this.check(); if (rows.has(ns)) rows.get(ns).phase = 'done'; },
    });
  }
}

/** Saves an ordinary copy of a locked backup next to it, for other programs or for somebody without the password. */
export class UnlockJob extends Task {
  failure = 'The backup couldn\'t be unlocked';

  constructor({ file, password }) {
    super();
    needFile(file);
    if (!isLocked(file)) throw new Problem('This backup isn\'t locked', '', 'Any program that reads mongodump archives can open it.');
    const copy = path.join(path.dirname(file), `${bare(path.basename(file))}${EXTENSION}`);
    if (fs.existsSync(copy)) throw new Problem('There\'s already an unlocked copy', copy, 'Delete or move it first if you want a new one.');
    Object.assign(this, { from: file, password, file: copy });
    this.state = { kind: 'unlock', status: 'running', file: copy, folder: path.dirname(copy), startedAt: Date.now(), error: null, read: 0, bytes: 0, left: [], items: [] };
  }

  async work() {
    const temp = `${this.file}.partial`;
    const { size } = fs.statSync(this.from);
    const { start, stream } = await unlocker(this.from, this.password);
    const input = fs.createReadStream(this.from, { start });
    const count = new Transform({ transform: (chunk, _, next) => { this.state.bytes += chunk.length; this.state.read = Math.min(99, Math.floor((input.bytesRead / size) * 100)); next(null, chunk); } });
    try {
      await pipeline(input, stream, count, fs.createWriteStream(temp, { flags: 'wx' }), { signal: this.abort.signal });
      this.check();
      fs.renameSync(temp, this.file);
    } catch (err) { fs.rmSync(temp, { force: true }); throw err; }
  }
}

/** The backups in the usual folder, and any `others` that were saved somewhere else. */
export function listBackups(others = []) {
  const folder = backupFolder();
  const here = fs.existsSync(folder) ? fs.readdirSync(folder).filter(isBackup).map((f) => path.join(folder, f)) : [];
  // Windows doesn't tell upper and lower case apart, so one file can be known by two names.
  const same = (f) => (process.platform === 'win32' ? f.toLowerCase() : f);
  return [...new Map([...others.filter((f) => fs.existsSync(f)), ...here].map((f) => [same(f), f])).values()].map((file) => {
    const { size, mtimeMs } = fs.statSync(file);
    return { file, name: bare(path.basename(file)), locked: file.endsWith(LOCKED), size, at: mtimeMs };
  }).sort((a, b) => b.at - a.at);
}

/** Puts a backup back. Collections that already exist are skipped, never changed. */
export class RestoreJob extends Task {
  failure = 'The restore didn\'t finish';

  /** `only` names the collections to put back, as "database.collection". Without it, that's all of them. */
  constructor({ link, file, rename = {}, only = null, password = null }) {
    super();
    if (!link.info.writable) throw new Problem('This server is read-only', '', 'Connect to the primary.');
    for (const name of Object.values(rename)) if (!validDbName(name)) throw new Problem(`"${name}" can't be used as a database name`, '', 'Pick another name.');
    if (only && !only.length) throw new Problem('Choose at least one collection');
    Object.assign(this, { link, file, rename, only: only && new Set(only), password });
    this.state = { kind: 'restore', status: 'running', file, folder: path.dirname(file), startedAt: Date.now(), error: null, left: [], items: [] };
  }

  async work() {
    const reader = await Reader.open(this.file, this.password);
    this.made = [];
    try {
      const items = (await reader.contents()).filter((c) => !this.only || this.only.has(`${c.db}.${c.name}`)).map((c) => ({ ...c, toDb: Object.hasOwn(this.rename, c.db) ? this.rename[c.db].trim() : c.db }));
      if (this.only && items.length < this.only.size) throw new Problem('Some of these collections aren\'t in this backup', '', 'Choose the backup again to see what\'s inside.');
      const targets = items.map((c) => `${c.toDb}.${c.name}`);
      if (new Set(targets).size !== targets.length) throw new Problem('Two collections would end up with the same name', '', 'Give one of the databases a different name.');
      this.state.items = items.map((c) => row({ ...c, db: c.toDb, count: null }));
      const byNs = new Map(items.map((c, i) => [`${c.db}.${c.name}`, { ...c, spec: pack({ options: c.options, indexes: c.indexes }), row: this.state.items[i], crc: new Crc64() }]));
      const target = { target: this.link };
      for (const c of byNs.values()) if (c.type === 'timeseries') { c.skip = true; c.row.phase = 'skipped'; c.row.note = 'Time-series collections need the mongorestore tool'; }

      for (;;) {
        const head = await reader.next(true);
        if (head === undefined) break;
        if (head === null) throw damaged('Its sections are out of order.');
        const { db, collection, EOF, CRC } = BSON.deserialize(head, { promoteLongs: false });
        const c = byNs.get(`${db}.${collection}`);
        if (c && !c.skip && !c.created && c.type !== 'view') await this.create(c);
        let batch = [];
        let bytes = 0;
        const flush = async () => {
          if (batch.length) await this.link.client.db(c.toDb).collection(c.name).insertMany(batch, { ordered: false });
          c.row.done += batch.length;
          batch = [];
          bytes = 0;
        };
        for (let raw = await reader.next(); raw; raw = await reader.next()) {
          this.check();
          if (!c || c.skip) continue;
          c.crc.update(raw);
          batch.push(decode(raw).doc);
          bytes += raw.length;
          c.row.bytes += raw.length;
          if (batch.length >= 1000 || bytes > 8e6) await flush();
        }
        if (c && !c.skip) await flush();
        if (EOF && c && !c.skip && c.type !== 'view') {
          if (!c.crc.value().equals(CRC)) throw damaged(`The contents of ${collection} don't match its checksum.`);
          await buildIndexes(target, c);
          await applyValidator(target, c);
          c.complete = true;
          c.row.phase = 'done';
        }
      }
      for (const c of byNs.values()) {
        if (c.type !== 'view' || c.skip) continue;
        this.check();
        await this.create(c);
        if (!c.skip) { c.complete = true; c.row.phase = 'done'; }
      }
      if ([...byNs.values()].some((c) => !c.skip && !c.complete)) throw damaged('Some collections are missing from it.');
    } catch (err) {
      // Only collections that this restore created and didn't finish. A file can hold several of them mixed together.
      for (const c of this.made) if (!c.complete) await this.link.client.db(c.toDb).dropCollection(c.name).catch(() => {});
      throw err;
    } finally { reader.close(); }
  }

  async create(c) {
    const db = this.link.client.db(c.toDb);
    // Asked first, because MongoDB reports success for "creating" an identical collection that already exists,
    // and existing data must never be mistaken for something this restore made.
    let exists = (await db.listCollections({ name: c.name }, { nameOnly: true }).toArray()).length > 0;
    if (!exists) {
      try { await db.command({ create: c.name, ...createOptions(c.options) }); } catch (err) {
        if (err.code !== 48) throw err;
        exists = true;
      }
    }
    if (exists) {
      c.skip = true;
      c.row.phase = 'skipped';
      c.row.note = 'Already exists, so it was left alone';
      return;
    }
    c.created = true;
    c.row.phase = 'running';
    this.made.push(c);
  }
}
