import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { allNews, fromNotes, toNotes } from '../../src/update/news.js';
import { newer } from '../../src/update/update.js';

test('this version has news, and every version comes out of its release notes the same', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../package.json'), 'utf8'));
  const news = allNews();
  assert.equal(news[0].version, version, 'write what\'s new in src/news.json');
  for (const [i, n] of news.entries()) {
    assert.ok(!news[i + 1] || newer(n.version, news[i + 1].version), 'newest first');
    assert.match(n.date, /^\d{4}-\d\d-\d\d$/);
    assert.ok([undefined, true].includes(n.quiet));
    assert.ok(n.items.length > 0);
    assert.deepEqual(fromNotes(toNotes(n)), n.items);
  }
});

test('notes that somebody wrote by hand are safe to show', () => {
  assert.deepEqual(fromNotes('## Title\r\n* **Bold** and `code`\r\nJust text\r\n- [x](https://example.com)\r\n  - <b>inside</b>\r\n-\r\n'), ['Bold and code', '<b>inside</b>']);
  for (const odd of [undefined, null, 5, {}, '', 'No points here']) assert.deepEqual(fromNotes(odd), []);
  assert.equal(fromNotes('- a\n'.repeat(500)).length, 12);
  assert.equal(fromNotes(`- ${'a'.repeat(5000)}`)[0].length, 301);
});
