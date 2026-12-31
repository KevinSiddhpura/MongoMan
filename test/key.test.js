// Who may talk to the app, and what starting it a second time does. No database is needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, mock, test } from 'node:test';
import { createApp } from '../src/app.js';
import { Key, readKey } from '../src/key.js';
import { tempDir, waitFor } from './helpers/harness.js';

const running = new Set();
after(() => { for (const child of running) child.kill('SIGKILL'); });

test('a ticket gives the key once, and not for long', () => {
  const key = new Key('secret');
  const ticket = key.ticket();
  assert.equal(key.trade('another'), null);
  assert.equal(key.trade(ticket), 'secret');
  assert.equal(key.trade(ticket), null);
  mock.timers.enable({ apis: ['Date'] });
  const old = key.ticket();
  mock.timers.tick(6 * 60_000);
  assert.equal(key.trade(old), null);
  mock.timers.reset();
  assert.equal(new Key().ticket(), null);
});

test('without the key nothing is answered, also not a report', async () => {
  const key = new Key('secret');
  const { server, shutdown } = createApp({ dataDir: tempDir(), key });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (name, given, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${name}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: given ? { 'x-mongoman': given } : {} });
  try {
    for (const name of ['state', 'connections', 'report?id=x', 'nothing']) {
      assert.equal((await ask(name)).status, 403, name);
      const refused = await ask(name, '1');
      assert.deepEqual([refused.status, await refused.json()], [401, { app: 'mongoman', locked: true }], name);
    }
    assert.equal((await ask('ticket', '1', {})).status, 401);
    assert.equal((await ask('key', '1', { ticket: 'guess' })).status, 401);
    assert.deepEqual(await (await ask('key', '1', { ticket: key.ticket() })).json(), { key: 'secret' });
    assert.equal((await ask('state', 'secret')).status, 200);
  } finally { await shutdown(); server.closeAllConnections(); server.close(); }
});

test('starting MongoMan again gives a way in, but not from another folder', { timeout: 60000 }, async () => {
  const [home, other] = [tempDir(), tempDir()];
  const port = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  const { MONGOMAN_KEY, ...rest } = process.env;
  const start = (data) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/start.js')], { env: { ...rest, MONGOMAN_DATA: data, NO_OPEN: '1', PORT: String(port), MONGOMAN_TEST_RELEASES: 'http://127.0.0.1:1' } });
    running.add(child);
    const it = { child, out: '', ended: new Promise((r) => child.on('exit', r)) };
    for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (d) => { it.out += d; });
    return it;
  };
  const first = start(home);
  await waitFor(() => /#\/ticket\/\w+/.test(first.out), 'the app', 20000);
  const key = readKey(home);
  assert.match(key, /^[0-9a-f]{64}$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, 'key')).mode & 0o777, 0o600);
  const [second, third] = [start(home), start(other)];
  assert.deepEqual([await second.ended, await third.ended], [0, 1]);
  assert.match(third.out, /already running from another folder/);
  const [, ticket] = second.out.match(/already running at .*#\/ticket\/(\w+)/);
  const traded = await fetch(`http://127.0.0.1:${port}/api/key`, { method: 'POST', body: JSON.stringify({ ticket }), headers: { 'x-mongoman': '1' } });
  assert.deepEqual(await traded.json(), { key });
  assert.equal(readKey(home), key, 'the second one leaves the key alone');
  await fetch(`http://127.0.0.1:${port}/api/quit`, { method: 'POST', body: '{}', headers: { 'x-mongoman': key } });
  assert.equal(await first.ended, 0);
});
