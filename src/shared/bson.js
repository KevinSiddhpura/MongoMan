// Exact BSON decoding. Plain JavaScript objects reorder integer-like keys ("10" moves before "a"),
// and promoted numbers lose their int/long/double type, so copies are checked byte for byte.
import { BSON } from 'mongodb';

const KEEP_TYPES = { promoteValues: false, promoteLongs: false, promoteBuffers: false, bsonRegExp: true };
const INTEGER_LIKE = /^(0|[1-9]\d*)$/;

export const encode = (doc) => Buffer.from(BSON.serialize(doc, { ignoreUndefined: false }));

function decodeFast(raw) {
  return BSON.deserialize(raw, KEEP_TYPES);
}

// Order-preserving decode: any level whose keys an object would reorder becomes a Map.
function decodeOrdered(raw, isArray = false) {
  const entries = [];
  for (const [type, nameOffset, nameLength, offset, length] of BSON.onDemand.parseToElements(raw)) {
    const name = Buffer.from(raw.subarray(nameOffset, nameOffset + nameLength)).toString('utf8');
    const body = raw.subarray(offset, offset + length);
    let value;
    if (type === 3) value = decodeOrdered(body);
    else if (type === 4) value = decodeOrdered(body, true);
    else {
      const element = raw.subarray(nameOffset - 1, offset + length);
      const single = Buffer.alloc(element.length + 5);
      single.writeInt32LE(single.length, 0);
      single.set(element, 4);
      value = decodeFast(single)[name];
    }
    entries.push([name, value]);
  }
  if (isArray) return entries.map(([, v]) => v);
  const names = new Set(entries.map(([n]) => n));
  const plain = names.size === entries.length && !entries.some(([n]) => INTEGER_LIKE.test(n) || n === '__proto__');
  return plain ? Object.fromEntries(entries) : new Map(entries);
}

/** @returns {{doc: object|Map, exact: boolean}} exact is false if the document cannot be reproduced byte for byte. */
export function decode(raw) {
  const same = (doc) => Buffer.compare(encode(doc), raw) === 0;
  try {
    const doc = decodeFast(raw);
    if (same(doc)) return { doc, exact: true };
  } catch { /* fall through to the ordered decoder */ }
  const doc = decodeOrdered(raw);
  return { doc, exact: same(doc) };
}

export const get = (doc, key) => (doc instanceof Map ? doc.get(key) : doc[key]);
export const keysOf = (doc) => (doc instanceof Map ? [...doc.keys()] : Object.keys(doc));

/** A document's _id as a compact string that survives a round trip through a file. */
export const packId = (id) => encode({ _id: id }).toString('base64');
export const unpackId = (text) => get(decode(Buffer.from(text, 'base64')).doc, '_id');

export const pack = (value) => encode({ value }).toString('base64');
export const unpack = (text) => get(decode(Buffer.from(text, 'base64')).doc, 'value');

/** Stable text for comparing options and indexes; numeric types are compared by value. */
export function canonical(value) {
  if (value instanceof Map) return `{${[...value].map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    if (['Int32', 'Double', 'Long'].includes(value._bsontype)) return String(Number(value.toString()));
    if (value._bsontype || value instanceof Date) return BSON.EJSON.stringify({ v: value });
    return canonical(new Map(Object.entries(value)));
  }
  return JSON.stringify(value) ?? 'undefined';
}
