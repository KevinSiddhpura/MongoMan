// Backups that only open with a password. A locked file is a header, then the ordinary backup cut into pieces that
// are each encrypted with AES-256-GCM:
//   "MMLOCK01", 1 byte (scrypt's N, as a power of 2), 16 bytes salt, 7 bytes nonce, 32 bytes that prove the password
//   up to 64 KB and a 16 byte tag, again and again
// Every piece is tied to the header, to its place in the file and to being the last one or not, so nothing can be
// changed, swapped or cut off without it being noticed. The password itself is never stored.
import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { Transform } from 'node:stream';
import { promisify } from 'node:util';
import { Problem } from '../shared/connection.js';

const MAGIC = Buffer.from('MMLOCK01');
const HEADER = 64;
const PIECE = 64 * 1024;
const TAG = 16;
const COST = 17; // About 128 MB of memory and a third of a second, for every password somebody tries.
const SHORTEST = 8;

const derive = promisify(scrypt);
/** Letters with accents can be typed in two ways that look the same, so both count as one. */
async function open(password, header) {
  const N = 2 ** header[8];
  const all = await derive(String(password).normalize('NFC'), header.subarray(9, 25), 64, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
  return { key: all.subarray(0, 32), proof: all.subarray(32) };
}
const nonce = (header, n, last) => { const out = Buffer.alloc(12); header.copy(out, 0, 25, 32); out.writeUInt32BE(n, 7); out[11] = last ? 1 : 0; return out; };

/** Cuts a stream into pieces of `size`. `each` is told which one is the last, which can be shorter or empty. */
function pieces(size, each) {
  let held = Buffer.alloc(0);
  let n = 0;
  return new Transform({
    transform(chunk, _, next) {
      try {
        held = held.length ? Buffer.concat([held, chunk]) : chunk;
        while (held.length > size) { this.push(each(held.subarray(0, size), n++, false)); held = held.subarray(size); }
        next();
      } catch (err) { next(err); }
    },
    flush(next) { try { this.push(each(held, n, true)); next(); } catch (err) { next(err); } },
  });
}

export function checkPassword(password) {
  if (typeof password !== 'string' || password.length < SHORTEST) throw new Problem('That password is too short', '', `Use ${SHORTEST} characters or more. A few words in a row are easy to remember and hard to guess.`);
}

/** A stream that locks whatever goes through it. */
export async function locker(password) {
  checkPassword(password);
  const header = Buffer.concat([MAGIC, Buffer.from([COST]), randomBytes(23), Buffer.alloc(32)]);
  const { key, proof } = await open(password, header);
  proof.copy(header, 32);
  const stream = pieces(PIECE, (piece, n, last) => {
    const cipher = createCipheriv('aes-256-gcm', key, nonce(header, n, last)).setAAD(header);
    return Buffer.concat([cipher.update(piece), cipher.final(), cipher.getAuthTag()]);
  });
  stream.push(header);
  return stream;
}

/** The first bytes of a file, however short it is. */
export function headOf(file, length) {
  const head = Buffer.alloc(length);
  const fd = fs.openSync(file, 'r');
  try { return head.subarray(0, fs.readSync(fd, head, 0, length, 0)); } finally { fs.closeSync(fd); }
}
export const isLocked = (file) => headOf(file, MAGIC.length).equals(MAGIC);

/** What to read a locked file with: where its contents start, and a stream that unlocks them. */
export async function unlocker(file, password) {
  const header = headOf(file, HEADER);
  if (header.length < HEADER || header[8] < 14 || header[8] > 20) throw new Problem('This backup file is damaged or incomplete', 'Its beginning can\'t be read.', 'Try another backup.');
  if (!password) throw new Problem('This backup is locked', '', 'Type the password it was made with.');
  const { key, proof } = await open(password, header);
  if (!timingSafeEqual(proof, header.subarray(32))) throw new Problem('That password doesn\'t open this backup', '', 'Check capital letters and the keyboard language. Without the right password, nobody can open it.');
  const stream = pieces(PIECE + TAG, (piece, n, last) => {
    try {
      const at = piece.length - TAG;
      const decipher = createDecipheriv('aes-256-gcm', key, nonce(header, n, last), { authTagLength: TAG }).setAAD(header).setAuthTag(piece.subarray(at));
      return Buffer.concat([decipher.update(piece.subarray(0, at)), decipher.final()]);
    } catch { throw new Problem('This backup file is damaged or incomplete', 'Part of it was changed or is missing.', 'Try another backup.'); }
  });
  return { start: HEADER, stream };
}
