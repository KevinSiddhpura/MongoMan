import test from 'node:test';
import assert from 'node:assert/strict';
import { nextSort, sorted } from '../../ui/src/lib/sort.js';

const order = (list, down) => sorted(list.map((v, i) => ({ v, i })), (r) => r.v, down).map((r) => r.v);

test('numbers, text and dates are put in order', () => {
  assert.deepEqual(order([10, 9, -1, 2.5]), [-1, 2.5, 9, 10]);
  assert.deepEqual(order([10, 9, -1, 2.5], true), [10, 9, 2.5, -1]);
  assert.deepEqual(order(['shop10', 'Shop2', 'apple']), ['apple', 'Shop2', 'shop10'], 'the way people count, whatever the capitals');
  const [early, late] = [new Date(0), new Date(1e12)];
  assert.deepEqual(order([late, early]), [early, late]);
  assert.deepEqual(order([9007199254740993n, 9007199254740992n, 5]), [5, 9007199254740992n, 9007199254740993n], 'long numbers keep every digit');
});

test('missing values come last both ways', () => {
  const list = [null, 3, undefined, 1, '', NaN, 0];
  assert.deepEqual(order(list), [0, 1, 3, null, undefined, '', NaN]);
  assert.deepEqual(order(list, true), [3, 1, 0, null, undefined, '', NaN]);
});

test('different kinds stay together', () => {
  assert.deepEqual(order([true, 'b', 2, 'a', false, 1]), [1, 2, 'a', 'b', false, true]);
});

test('equal rows stay as they were, and the list itself is left alone', () => {
  const rows = [{ n: 1, id: 'a' }, { n: 0, id: 'b' }, { n: 1, id: 'c' }];
  assert.deepEqual(sorted(rows, (r) => r.n).map((r) => r.id), ['b', 'a', 'c']);
  assert.deepEqual(sorted(rows, (r) => r.n, true).map((r) => r.id), ['a', 'c', 'b']);
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'c']);
});

test('pressing a column goes low to high, high to low, and back', () => {
  const up = nextSort(null, 'size');
  assert.deepEqual(up, { key: 'size', down: false });
  const down = nextSort(up, 'size');
  assert.deepEqual(down, { key: 'size', down: true });
  assert.equal(nextSort(down, 'size'), null);
  assert.deepEqual(nextSort(down, 'name'), { key: 'name', down: false });
});
