// The packed app in a release: an ordinary .tar.gz file. Node.js can't read those by itself, and only plain files are needed.
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzipSync } from 'node:zlib';

const BLOCK = 512;
const LARGEST = 300 * 1024 * 1024;
const padded = (size) => Math.ceil(size / BLOCK) * BLOCK;
const checksum = (head) => { let sum = 0; for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : head[i]; return sum; };

/** Files are [{ name, mode, body }], with / in every name. */
export function pack(files) {
  const parts = [];
  for (const { name, mode = 0o644, body } of files) {
    const cut = Buffer.byteLength(name) > 100 ? name.lastIndexOf('/', 154) : -1;
    const [prefix, last] = [name.slice(0, Math.max(0, cut)), name.slice(cut + 1)];
    if (Buffer.byteLength(last) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`This path is too long to pack: ${name}`);
    const head = Buffer.alloc(BLOCK);
    const put = (text, at) => head.write(text, at, 'utf8');
    const number = (value, at, length) => put(value.toString(8).padStart(length - 1, '0'), at);
    put(last, 0); number(mode, 100, 8); number(0, 108, 8); number(0, 116, 8); number(body.length, 124, 12); number(0, 136, 12);
    put('0', 156); put('ustar\u000000', 257); put(prefix, 345);
    put(`${checksum(head).toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(head, body, Buffer.alloc(padded(body.length) - body.length));
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(BLOCK * 2)]), { level: 9 });
}

/** A name that stays inside the folder it's unpacked in, also on Windows. */
const safe = (name) => name !== '' && !/[\\:\0]/.test(name) && !path.posix.isAbsolute(name) && name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** The files inside. Anything that isn't a plain file with a safe name is refused, and so is a file that's cut off. */
export async function unpack(packed) {
  const all = await promisify(gunzip)(packed, { maxOutputLength: LARGEST });
  const files = [];
  for (let at = 0; ;) {
    const head = all.subarray(at, at + BLOCK);
    if (head.length < BLOCK) throw new Error('The end is missing');
    if (head.every((b) => b === 0)) return files;
    const text = (from, length) => { const part = head.subarray(from, from + length); const end = part.indexOf(0); return part.toString('utf8', 0, end < 0 ? length : end); };
    const number = (from, length) => parseInt(text(from, length).trim() || '0', 8);
    if (number(148, 8) !== checksum(head)) throw new Error('Part of it is damaged');
    const name = [text(345, 155), text(0, 100)].filter(Boolean).join('/');
    const size = number(124, 12);
    if (text(156, 1) !== '0' || !safe(name)) throw new Error(`It holds something that doesn't belong there: ${name}`);
    const body = all.subarray(at + BLOCK, at + BLOCK + size);
    if (body.length !== size) throw new Error('The end is missing');
    files.push({ name, mode: number(100, 8), body });
    at += BLOCK + padded(size);
  }
}
