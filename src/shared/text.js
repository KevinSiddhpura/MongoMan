// Documents as text people can read and edit. Every data type survives the trip there and back:
// a plain 5 is an Int32, 5.5 a Double, and anything a plain value can't express is written as Extended JSON.
import { BSON, Double, Int32, Long } from 'mongodb';
import { Problem } from './connection.js';

const EXTENDED = new Set(['$oid', '$date', '$numberInt', '$numberLong', '$numberDouble', '$numberDecimal', '$binary', '$uuid', '$regularExpression', '$timestamp', '$minKey', '$maxKey', '$symbol', '$code', '$dbPointer', '$undefined']);
const INT32 = 2 ** 31;
const extended = (value) => JSON.parse(BSON.EJSON.stringify({ value }, { relaxed: false })).value;

function plain(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return plain(Number.isInteger(value) && Math.abs(value) < INT32 && !Object.is(value, -0) ? new Int32(value) : new Double(value));
  if (value?._bsontype === 'Int32') return String(value.valueOf());
  if (value?._bsontype === 'Double') { const n = value.valueOf(); return Number.isFinite(n) && !Number.isInteger(n) ? JSON.stringify(n) : null; }
  if (value?._bsontype === 'Long') { const n = value.toNumber(); return Number.isSafeInteger(n) && (n >= INT32 || n < -INT32) ? String(n) : null; }
  return null;
}

const inline = (v) => (Array.isArray(v) ? `[${v.map(inline).join(', ')}]` : v && typeof v === 'object' ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }` : JSON.stringify(v));

export function write(value, indent = '') {
  const simple = plain(value);
  if (simple !== null) return simple;
  const next = `${indent}  `;
  if (Array.isArray(value)) return value.length ? `[\n${value.map((v) => next + write(v, next)).join(',\n')}\n${indent}]` : '[]';
  if (value === undefined) return '{ "$undefined": true }';
  if (value instanceof Date && value.getUTCFullYear() >= 1 && value.getUTCFullYear() <= 9999) return `{ "$date": "${value.toISOString()}" }`;
  if (value._bsontype || value instanceof Date) return inline(extended(value));
  const entries = value instanceof Map ? [...value] : Object.entries(value);
  return entries.length ? `{\n${entries.map(([k, v]) => `${next}${JSON.stringify(k)}: ${write(v, next)}`).join(',\n')}\n${indent}}` : '{}';
}

const CALLS = {
  ObjectId: (v) => ({ $oid: v }), ISODate: (v) => ({ $date: v }), Date: (v) => ({ $date: v }), NumberInt: (v) => ({ $numberInt: String(v) }), NumberLong: (v) => ({ $numberLong: String(v) }),
  NumberDecimal: (v) => ({ $numberDecimal: String(v) }), UUID: (v) => ({ $uuid: v }),
};

/** A number inside a call, such as NumberLong(5). An ordinary number would round a long one. */
function asTyped(call, value, typed) {
  if (!call.startsWith('Number')) return Number(value.toString());
  return call === 'NumberDecimal' && /^-?\d/.test(typed) ? typed : value.toString();
}

/** Reads JSON, Extended JSON and the usual shell style: { city: 'Pune', _id: ObjectId("…") }. Keeps the order of fields. */
export function read(text) {
  const s = String(text ?? '');
  let i = 0;
  const fail = (what) => { const line = s.slice(0, i).split('\n').length; throw new Problem('That text can\'t be read', `${what} (line ${line}).`, 'Check for a missing comma, quote or bracket near there.'); };
  const space = () => { for (;;) { while (/\s/.test(s[i] ?? '')) i++; if (s.startsWith('//', i)) { while (i < s.length && s[i] !== '\n') i++; } else return; } };
  const eat = (c) => { space(); if (s[i] !== c) fail(`Expected ${c}${i < s.length ? ` but found ${s[i]}` : ' before the end'}`); i++; };
  const make = (v, from) => { try { const out = BSON.EJSON.parse(JSON.stringify({ v }), { relaxed: false }).v; if (out instanceof Date && Number.isNaN(out.getTime())) throw new Error(); return out; } catch { i = from; return fail('This value isn\'t valid'); } };

  function string() {
    const quote = s[i];
    const start = i++;
    let out = '';
    while (i < s.length && s[i] !== quote) {
      if (s[i] === '\n') { i = start; fail('This text has no closing quote'); }
      if (s[i] !== '\\') { out += s[i++]; continue; }
      const c = s[i + 1];
      if (c === 'u') {
        const hex = s.slice(i + 2, i + 6);
        if (!/^[\da-f]{4}$/i.test(hex)) fail('Bad \\u code');
        out += String.fromCharCode(parseInt(hex, 16)); i += 6;
      } else {
        const known = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '\\': '\\', '/': '/', '"': '"', '\'': '\'' }[c];
        if (known === undefined) fail('Unknown character after \\');
        out += known; i += 2;
      }
    }
    if (i >= s.length) { i = start; fail('This text has no closing quote'); }
    i++;
    return out;
  }
  function object() {
    const start = i++;
    const entries = [];
    for (space(); s[i] !== '}'; space()) {
      let key;
      if (s[i] === '"' || s[i] === '\'') key = string();
      else { const m = /^[\w$][\w$.]*/.exec(s.slice(i, i + 500)); if (!m) fail(i < s.length ? `Expected a field name but found ${s[i]}` : 'A } is missing'); key = m[0]; i += key.length; }
      if (entries.some(([k]) => k === key)) fail(`The field "${key}" is there twice`);
      eat(':');
      entries.push([key, value()]);
      space();
      if (s[i] === ',') i++; else if (s[i] !== '}') fail(i < s.length ? `Expected , or } but found ${s[i]}` : 'A } is missing');
    }
    i++;
    if (EXTENDED.has(entries[0]?.[0])) {
      const raw = (v) => (v?._bsontype || v instanceof Date ? extended(v) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, raw(x)])) : v);
      const end = i;
      const out = make(Object.fromEntries(entries.map(([k, v]) => [k, ['$date'].includes(k) && v?._bsontype === 'Int32' ? new Date(v.valueOf()).toISOString() : k === '$timestamp' ? { t: Number(v.t), i: Number(v.i) } : raw(v)])), start);
      i = end;
      return out;
    }
    const simple = !entries.some(([k]) => /^(0|[1-9]\d*)$/.test(k) || k === '__proto__');
    return simple ? Object.fromEntries(entries) : new Map(entries);
  }
  function value() {
    space();
    const c = s[i];
    if (c === undefined) fail('Something is missing at the end');
    if (c === '{') return object();
    if (c === '"' || c === '\'') return string();
    if (c === '[') {
      const list = [];
      i++;
      for (space(); s[i] !== ']'; space()) {
        list.push(value()); space();
        if (s[i] === ',') i++; else if (s[i] !== ']') fail(i < s.length ? `Expected , or ] but found ${s[i]}` : 'A ] is missing');
      }
      i++;
      return list;
    }
    if (c === '/') {
      const m = /^\/((?:\\.|[^/\\\n])+)\/([a-z]*)/.exec(s.slice(i));
      if (!m) fail('This pattern has no closing /');
      const start = i;
      i += m[0].length;
      return make({ $regularExpression: { pattern: m[1], options: [...m[2]].sort().join('') } }, start);
    }
    const number = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?(?![\w.])/.exec(s.slice(i, i + 400));
    if (number) {
      i += number[0].length;
      if (number[1] || number[2] || number[0] === '-0') return new Double(Number(number[0]));
      const big = BigInt(number[0]);
      if (big >= -(2n ** 31n) && big < 2n ** 31n) return new Int32(Number(big));
      if (big >= -(2n ** 63n) && big < 2n ** 63n) return Long.fromString(number[0]);
      fail('This whole number is too large. Write it as { "$numberDecimal": "…" }');
    }
    const word = /^(?:new\s+)?([A-Za-z]+)/.exec(s.slice(i, i + 60));
    if (word) {
      const start = i;
      i += word[0].length;
      if (['true', 'false', 'null'].includes(word[0])) return { true: true, false: false, null: null }[word[0]];
      if (Object.hasOwn(CALLS, word[1])) {
        eat('(');
        space();
        const from = i;
        const inner = value();
        const typed = s.slice(from, i);
        eat(')');
        const end = i;
        const out = make(CALLS[word[1]](inner?._bsontype ? asTyped(word[1], inner, typed) : inner), start);
        i = end;
        return out;
      }
      i = start;
      fail(`"${word[0]}" isn't in quotes`);
    }
    return fail(`Didn't expect ${c}`);
  }
  const out = value();
  space();
  if (i < s.length) fail(`Didn't expect ${s[i]} after the end`);
  return out;
}

const isObject = (v) => v instanceof Map || (v && typeof v === 'object' && !Array.isArray(v) && !v._bsontype && !(v instanceof Date));
/** An object, or {} when the text is empty. */
export function readObject(text, what) {
  if (!String(text ?? '').trim()) return {};
  const v = read(text);
  if (!isObject(v)) throw new Problem(`${what} must be in curly brackets`, '', 'For example: { "city": "Pune" }');
  return v;
}
export { isObject };
