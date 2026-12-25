import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pieces } from '../../ui/src/lib/code.js';

const kinds = (text) => pieces(text).filter(([k]) => k !== 'mark').map(([k, s]) => [k, s.trim()]);

test('every kind of value in a document is told apart', () => {
  assert.deepEqual(kinds('{ "_id": { "$oid": "6aab" }, "at": { "$date": "2026-01-31T00:00:00Z" }, "s": "a: \\"b\\"", "n": -1.5e3, "ok": true, "x": null }'), [
    ['name', '"_id"'], ['name', '"$oid"'], ['id', '"6aab"'], ['name', '"at"'], ['name', '"$date"'], ['date', '"2026-01-31T00:00:00Z"'],
    ['name', '"s"'], ['text', '"a: \\"b\\""'], ['name', '"n"'], ['number', '-1.5e3'], ['name', '"ok"'], ['flag', 'true'], ['name', '"x"'], ['empty', 'null']]);
});

test('filters may leave out quotes, and half-typed text is fine', () => {
  assert.deepEqual(kinds("{ total: { $gt: 100 }, city: 'Oslo', by: ObjectId('6a') }"), [['name', 'total'], ['name', '$gt'], ['number', '100'], ['name', 'city'], ['text', "'Oslo'"], ['name', 'by'], ['name', 'ObjectId'], ['id', "'6a'"]].filter(Boolean));
  for (const text of ['', '{', '{ "a', '{ "a": "b\n}', "it's\\", '  \n\n', '\u{1F600} é "x": 1', '{"$date": {"$numberLong": "5"}, "b": "c"}', 'x'.repeat(100_001)]) assert.equal(pieces(text).map((p) => p[1]).join(''), text);
});
