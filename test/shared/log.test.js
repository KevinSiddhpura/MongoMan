import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from '../../src/app.js';
import { createLog } from '../../src/shared/log.js';
import { startMongod, tempDir } from '../helpers/harness.js';

test('a console that is held up never holds up the app', async () => {
  const written = [];
  let release;
  const log = createLog({ keep: 3, write: (text, done) => { written.push(text); release = done; } });
  log('one');
  for (let i = 2; i <= 10; i++) log(`line ${i}`);
  assert.equal(written.length, 1, 'nothing more is written while the console is stuck');
  const start = Date.now();
  await log.flush(100);
  assert.ok(Date.now() - start < 2000, 'closing doesn\'t wait for it either');
  release();
  assert.match(written[1], /line 2\n.*line 3\n.*line 4\n\s+\(6 more lines weren't shown\)/);
  release();
  log('evil\u001b[2J\nname\u202e');
  assert.match(written[2], /^ {2}\d\d:\d\d:\d\d {2}evil \[2J name\n$/, 'names can\'t control the terminal');
});

test('the console shows what happens, without passwords', async () => {
  const [a, b] = await Promise.all([startMongod({ args: ['--auth'] }), startMongod()]);
  const password = 'p@ss/w0rd:%é';
  const lines = [];
  const { server, shutdown } = createApp({ dataDir: tempDir(), log: (text) => lines.push(text) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).json();
  const until = async (pattern) => { for (let i = 0; i < 200; i++) { if (lines.some((l) => pattern.test(l))) return; await sleep(50); } assert.fail(`${pattern} is missing from:\n${lines.join('\n')}`); };
  try {
    await a.client.db('admin').command({ createUser: 'boss', pwd: password, roles: ['root'] });
    const uri = (secret) => `mongodb://boss:${encodeURIComponent(secret)}@${a.addr}/?authSource=admin`;
    await call('connect', { side: 'source', uri: uri('wr0ng-secret') });
    await until(/Wrong username or password/);
    await call('connect', { side: 'source', uri: uri(password), save: 'Shop' });
    await call('connect', { side: 'target', uri: `mongodb://${b.addr}/` });
    await until(/^Connected to Shop \(/);
    const at = { side: 'source', db: 'shop', name: 'things' };
    await call('explore/unlock', { side: 'source', on: true });
    await call('explore/collection/add', at);
    await call('explore/insert', { ...at, text: '[{ "note": "private-text" }, { "n": 2 }]' });
    await until(/^Added 2 documents to shop\.things on Shop/);
    await call('start', { items: ['shop.things'], clash: 'skip', verifyAfter: 'full' });
    await until(/^Move: Verified: both sides match/);
    for (const p of [/^Moving 1 collection from Shop/, /^Copied shop\.things, 2 documents/, /^Move: Copy finished/]) await until(p);
    await call('backup', { side: 'source', db: 'shop', folder: tempDir() });
    await until(/^Backup finished: .*\.archive\.gz|^Backup finished: /);
    await until(/^Backed up shop\.things, 2 documents/);
    await call('disconnect', { side: 'target' });
    await until(/^Disconnected from /);
    const all = lines.join('\n');
    for (const secret of [password, encodeURIComponent(password), 'wr0ng-secret', 'private-text']) assert.ok(!all.includes(secret), secret);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); await Promise.all([a.stop(), b.stop()]); }
});
