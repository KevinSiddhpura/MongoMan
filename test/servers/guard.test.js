import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Guard } from '../../src/servers/guard.js';
import { Problem } from '../../src/shared/connection.js';
import { tempDir } from '../helpers/harness.js';

const part = (level, percent, text = 'x') => ({ level, percent, text });
const reading = (level = 'good', memory = level) => ({ level, memory: part(memory, 50, 'It is full.'), connections: part('good', 10), load: { level: 'good', rate: 7.5 }, disk: { level: null, missing: 'Not shown' }, slow: { level: 'good' } });
function setup({ dir = tempDir(), servers = ['Shop'], answer = () => reading(), away = () => false, address = 'db.example.com:27017' } = {}) {
  const told = []; const closed = []; const clock = { now: 1e12 }; const links = { source: null, target: null };
  const list = servers.map((name) => ({ id: name.toLowerCase(), name, address, needsPassword: name === 'Asks' }));
  const guard = new Guard(dir, {
    links, now: () => clock.now, away, notify: (n) => told.push(n), ask: async (link) => link.view(),
    connections: { list: () => list, name: (id) => list.find((c) => c.id === id)?.name ?? null, open: async (id) => id },
    open: async (id) => { const view = answer(id); if (view instanceof Error) throw view; return { view: () => view, client: { close: async () => { closed.push(id); } } }; },
  });
  const round = async (n = 1) => { for (let i = 0; i < n; i++) { clock.now += 300_000; await guard.check(); } };
  return { guard, told, closed, clock, links, list, round, dir };
}
const gone = new Problem('No answer from the server');

test('nothing is watched until it\'s turned on, and that is remembered', async () => {
  const dir = tempDir();
  const a = setup({ dir });
  assert.equal(a.guard.on, false);
  assert.deepEqual(fs.readdirSync(dir), []);
  a.guard.turn(true); await a.round();
  a.guard.stop();
  assert.deepEqual(a.guard.view('shop').points.map((p) => p.slice(1)), [['good', 50, 10, 7.5, null]]);
  const b = setup({ dir });
  assert.equal(b.guard.on, true);
  assert.equal(b.guard.view('shop').points.length, 1);
  assert.deepEqual(b.guard.view('__proto__').points, []);
  b.guard.stop();
});

test('trouble is told once, after a second look, and so is the end of it', async () => {
  let now = reading();
  const { guard, told, closed, round } = setup({ answer: () => now });
  guard.turn(true);
  await round(3);
  assert.deepEqual(told, []);
  now = gone; await round();
  assert.deepEqual(told, [], 'one missed answer alarms nobody');
  await round(3);
  assert.deepEqual(told, [{ title: 'Shop can\'t be reached', text: 'No answer from the server', bad: true }]);
  now = reading('bad'); await round(2);
  assert.deepEqual(told.at(-1), { title: 'Shop needs attention', text: 'Memory: It is full.', bad: true });
  now = reading('warn'); await round(4);
  assert.deepEqual(told.at(-1), { title: 'Shop is fine again', text: '', bad: false });
  assert.equal(told.length, 3);
  assert.equal(guard.view('shop').points.filter((p) => p[1] === 'gone').length, 4);
  assert.ok(closed.length > 0, 'its own connections are closed again');
  guard.stop();
});

test('a refused password is tried once, not every few minutes', async () => {
  let tries = 0;
  const { guard, told, round } = setup({ answer: () => { tries++; return new Problem('Wrong username or password'); } });
  guard.turn(true); await round(5);
  assert.deepEqual([tries, told.length], [1, 1]);
  guard.release('shop'); await round();
  assert.equal(tries, 2);
  guard.stop();
});

test('without a network only servers on this computer are looked at', async () => {
  const far = setup({ away: () => true, answer: () => gone });
  far.guard.turn(true); await far.round(3);
  assert.deepEqual([far.told, far.guard.view('shop').points], [[], []]);
  const near = setup({ away: () => true, address: 'localhost:27017' });
  near.guard.turn(true); await near.round();
  assert.equal(near.guard.view('shop').points.length, 1);
  far.guard.stop(); near.guard.stop();
});

test('open connections are used and left open, and a week is kept', async () => {
  const { guard, clock, closed, links, list, round } = setup({ servers: ['Shop', 'Asks'] });
  links.source = { saved: 'shop', view: () => reading(), client: { close: async () => assert.fail('not ours') } };
  guard.turn(true); await round();
  assert.deepEqual(closed, []);
  assert.deepEqual(guard.view('asks').points, [], 'nobody is there to type a password');
  clock.now += 8 * 24 * 3600_000; await round();
  assert.equal(guard.view('shop').points.length, 1);
  guard.forget('shop'); list.shift();
  assert.doesNotMatch(fs.readFileSync(path.join(guard.file), 'utf8'), /shop/);
  guard.stop();
});
