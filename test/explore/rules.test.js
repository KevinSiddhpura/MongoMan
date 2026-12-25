import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Int32 } from 'mongodb';
import { checkRules, getRules, saveRules, suggestRules } from '../../src/explore/rules.js';
import { read } from '../../src/shared/text.js';
import { rs } from '../helpers/setup.js';

const link = { get client() { return rs.client; } };
const at = { db: 'look', name: 'people' };
const db = () => rs.client.db('look');
const fails = (work, title) => assert.rejects(work, (e) => { assert.match(e.title ?? String(e), title); return true; });
const NONE = { text: '', level: 'strict', action: 'error' };

test('rules can be read, tried out, saved and removed', async () => {
  await db().collection('people').insertMany([{ _id: 1, name: 'Asha', age: 30 }, { _id: 2, name: 'Ravi' }, ...Array.from({ length: 8 }, (_, i) => ({ _id: 10 + i, age: i }))]);
  assert.deepEqual(await getRules(link, at), NONE);
  const text = '{ $jsonSchema: { required: ["name"], properties: { name: { bsonType: "string" } } } }';
  const broken = await checkRules(link, { ...at, text });
  assert.equal(broken.count, 8);
  assert.equal(broken.examples.length, 5);
  assert.equal((await checkRules(link, { ...at, text: '{ age: { $exists: true } }' })).count, 1);
  assert.deepEqual(await checkRules(link, { ...at, text: '' }), { count: 0, examples: [] });
  const saved = await saveRules(link, { ...at, text, level: 'moderate', action: 'error', was: NONE });
  assert.deepEqual([saved.level, saved.action], ['moderate', 'error']);
  assert.deepEqual(read(saved.text).$jsonSchema.required, ['name']);
  await assert.rejects(db().collection('people').insertOne({ age: 1 }), { code: 121 });
  await fails(saveRules(link, { ...at, text: '', level: 'strict', action: 'error', was: NONE }), /Someone else/);
  assert.deepEqual(await saveRules(link, { ...at, text: ' ', level: 'strict', action: 'error', was: saved }), NONE);
  await db().collection('people').insertOne({ age: 1 });
});

test('mistakes are explained and change nothing', async () => {
  await db().collection('people').insertOne({ a: 1 });
  const save = (more) => saveRules(link, { ...at, text: '{}', level: 'strict', action: 'error', was: NONE, ...more });
  await fails(save({ text: '{ $nope: 1 }' }), /didn't accept/);
  await fails(save({ text: '[1]' }), /curly/);
  await fails(save({ level: 'off' }), /Choose/);
  await fails(checkRules(link, { ...at, text: '{ $jsonSchema: { wrong: 1 } }' }), /didn't accept/);
  await db().createCollection('v', { viewOn: 'people', pipeline: [] });
  await fails(saveRules(link, { db: 'look', name: 'v', text: '{}', level: 'strict', action: 'error', was: NONE }), /view/);
  await fails(getRules(link, { db: 'look', name: 'gone' }), /doesn't exist/);
  assert.deepEqual(await getRules(link, at), NONE);
});

test('a suggestion fits every document it was made from', async () => {
  const coll = db().collection('people');
  await fails(suggestRules(link, at), /empty/);
  await coll.insertMany([{ name: 'Asha', n: new Int32(5), when: new Date(), tags: [], 10: 'x' }, { name: 'Ravi', n: 5.5, when: null, extra: { a: 1 } }]);
  const { sampled, text } = await suggestRules(link, at);
  assert.equal(sampled, 2);
  const schema = read(text).$jsonSchema;
  assert.deepEqual([...schema.required].sort(), ['n', 'name', 'when']);
  assert.equal(schema.properties.get('n').bsonType, 'number');
  assert.deepEqual(schema.properties.get('when').bsonType, ['date', 'null']);
  assert.equal((await checkRules(link, { ...at, text })).count, 0);
});
