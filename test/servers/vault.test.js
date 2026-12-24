import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { KeyLost, Vault } from '../../src/servers/vault.js';
import { tempDir } from '../helpers/harness.js';

/** Stands in for the operating system's password store. */
const fakeKeeper = (keys = new Map()) => ({ keys, made: 0, async put(id, key) { this.made++; keys.set(id, key); return 'fake'; }, async get(id) { if (!keys.has(id)) throw new KeyLost(); return keys.get(id); } });
const files = (dir) => fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');

test('remembered passwords are encrypted, tied to their server, and can be forgotten', async () => {
  const dir = tempDir();
  const keeper = fakeKeeper();
  const vault = new Vault(dir, keeper);
  await Promise.all([vault.save('a', 'mongodb://one/', 'first-secret'), vault.save('b', 'mongodb://two/', 'p@ss:é')]);
  assert.equal(keeper.made, 1, 'one key for both');
  const again = new Vault(dir, keeper);
  assert.equal(await again.load('a', 'mongodb://one/'), 'first-secret');
  assert.equal(await again.load('b', 'mongodb://two/'), 'p@ss:é');
  assert.equal(await again.load('a', 'mongodb://elsewhere/'), null, 'an edited address gets nothing');
  const text = files(dir);
  for (const secret of ['first-secret', Buffer.from('first-secret').toString('base64'), [...keeper.keys.values()][0]]) assert.ok(!text.includes(secret));

  const file = path.join(dir, 'passwords.json');
  const data = JSON.parse(text);
  fs.writeFileSync(file, JSON.stringify({ ...data, items: { ...data.items, a: data.items.b } }));
  assert.equal(await again.load('a', 'mongodb://one/'), null, 'a swapped entry gets nothing');
  fs.writeFileSync(file, text);
  again.remove('b');
  assert.equal(again.has('b'), false);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(data.items.b));
});

test('a lost key starts over, but a store that is only busy never wipes anything', async () => {
  const dir = tempDir();
  await new Vault(dir, fakeKeeper()).save('a', 'x', 'one');
  const before = files(dir);
  const busy = new Vault(dir, { put: async () => { throw new Error('locked'); }, get: async () => { throw new Error('locked'); } });
  assert.equal(await busy.load('a', 'x'), null);
  await assert.rejects(busy.save('b', 'y', 'two'));
  assert.equal(files(dir), before);

  const other = new Vault(dir, fakeKeeper()); // As if the folder was copied to another computer.
  assert.equal(await other.load('a', 'x'), null);
  await other.save('b', 'y', 'two');
  assert.deepEqual([other.has('a'), await other.load('b', 'y')], [false, 'two']);
});

test('Windows really locks and unlocks the key', { skip: process.platform !== 'win32' }, async () => {
  const dir = tempDir();
  await new Vault(dir).save('a', 'x', 'real-secret');
  assert.equal(await new Vault(dir).load('a', 'x'), 'real-secret');
  const file = path.join(dir, 'passwords.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const note = Buffer.from(data.note, 'base64'); note[note.length - 5] ^= 1;
  fs.writeFileSync(file, JSON.stringify({ ...data, note: note.toString('base64') }));
  const damaged = new Vault(dir);
  assert.equal(await damaged.load('a', 'x'), null);
  await damaged.save('a', 'x', 'new-secret');
  assert.equal(await new Vault(dir).load('a', 'x'), 'new-secret');
});
