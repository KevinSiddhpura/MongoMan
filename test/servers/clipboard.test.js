import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createApp } from '../../src/app.js';
import { Clipboard } from '../../src/servers/clipboard.js';
import { shareable } from '../../src/servers/connections.js';
import { clipboardKinds, readClipboard, REAL, writeClipboard } from '../helpers/clipboard.js';
import { startMongod, tempDir, waitFor } from '../helpers/harness.js';

// Stands in for Windows, with a file as the clipboard, so testing never touches the real one.
const HOLDER = `const fs = require('node:fs'); const file = process.argv[1]; const lines = require('node:readline').createInterface({ input: process.stdin }); let text;
lines.once('line', (l) => { text = Buffer.from(l, 'base64').toString(); fs.writeFileSync(file, text); console.log('ok'); });
lines.once('close', () => { if (fs.readFileSync(file, 'utf8') === text) fs.writeFileSync(file, ''); });`;
function pretend(options) {
  const file = path.join(tempDir(), 'clipboard');
  const started = [];
  const clipboard = new Clipboard({ start: () => { const child = spawn(process.execPath, ['-e', HOLDER, file], { stdio: ['pipe', 'pipe', 'ignore'] }); started.push(child); return child; }, ...options });
  return { clipboard, started, read: () => fs.readFileSync(file, 'utf8'), write: (text) => fs.writeFileSync(file, text) };
}

test('a copied secret leaves the clipboard by itself, but nothing newer does', async () => {
  const { clipboard, started, read, write } = pretend();
  await clipboard.copy('sécret');
  assert.equal(read(), 'sécret');
  assert.ok(!started[0].spawnargs.join(' ').includes('sécret'), 'other programs can see the arguments');
  await clipboard.copy('sécret');
  assert.equal(read(), 'sécret', 'the first copy doesn\'t clear the second one');
  await clipboard.clear();
  assert.equal(read(), '');
  await clipboard.copy('sécret');
  write('something newer');
  await clipboard.clear();
  assert.equal(read(), 'something newer');

  const short = pretend({ seconds: 0.2 });
  await short.clipboard.copy('sécret');
  await waitFor(() => short.read() === '', 'the clipboard to be cleared');
});

test('a clipboard that can\'t be used is explained', async () => {
  const failing = (code) => new Clipboard({ patience: 1500, start: () => spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'ignore'] }) });
  await assert.rejects(failing('process.exit(1)').copy('secret'), /couldn't be copied/);
  await assert.rejects(failing('setInterval(() => {}, 1000)').copy('secret'), /couldn't be copied/);
  await assert.rejects(new Clipboard({ start: () => spawn('no-such-program-here') }).copy('secret'), /couldn't be copied/);
  const other = new Clipboard({ start: null });
  assert.equal(other.can, false);
  await assert.rejects(other.copy('secret'), /only be copied on Windows/);
});

test('an address without its password has no other secrets either', () => {
  assert.equal(shareable('mongodb+srv://kevin:p%40ss@shop.example.net/?appName=x'), 'mongodb+srv://kevin:<password>@shop.example.net/?appName=x');
  assert.equal(shareable('mongodb://a.example:1,b.example:2/?replicaSet=rs'), 'mongodb://a.example:1,b.example:2/?replicaSet=rs');
  const hidden = shareable('mongodb://a.example/?tls=true&tlsCertificateKeyFilePassword=k3y&authMechanismProperties=AWS_SESSION_TOKEN:t0ken');
  assert.doesNotMatch(hidden, /k3y|t0ken/);
  assert.match(hidden, /tlsCertificateKeyFilePassword=<password>/);
});

test('an address is copied with or without its password, and the password never leaves through an answer or the log', async () => {
  const db = await startMongod({ args: ['--auth'] });
  const dataDir = tempDir();
  const password = 'p@ss/w0rd:%é';
  const uri = `mongodb://boss:${encodeURIComponent(password)}@${db.addr}/?authSource=admin`;
  const bare = `mongodb://boss:<password>@${db.addr}/?authSource=admin`;
  const { clipboard, read, write } = pretend();
  const said = []; // Everything that the page or the console could show.
  let app;
  const start = async () => {
    const { server, shutdown } = createApp({ dataDir, clipboard, log: (text) => said.push(text) });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    app = {
      call: async (route, body) => { const text = await (await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-mongoman': '1' } })).text(); said.push(text); return JSON.parse(text); },
      stop: async () => { await shutdown(); server.closeAllConnections(); server.close(); },
    };
  };
  await start();
  try {
    await db.client.db('admin').command({ createUser: 'boss', pwd: password, roles: ['root'] });
    await app.call('connect', { side: 'source', uri });
    assert.equal((await app.call('state')).canCopy, true);
    assert.deepEqual(await app.call('connections/address', { side: 'source' }), { address: bare });
    assert.deepEqual(await app.call('connections/copy', { side: 'source' }), { seconds: 60 }, 'one that isn\'t saved');
    assert.equal(read(), uri);
    assert.match((await app.call('connections/copy', { side: 'target' })).title, /Connect this server first/);

    const { saved: id } = await app.call('connections/save', { side: 'source', name: 'Shop' });
    write('');
    assert.deepEqual(await app.call('connections/address', { id }), { address: bare });
    assert.equal(read(), '', 'only the page copies this one');
    await app.call('connections/copy', { id });
    assert.equal(read(), uri);
    assert.ok(said.includes('Copied the address of Shop, with its password'));

    await app.stop();
    assert.equal(read(), '', 'closing clears it');
    await start();
    assert.match((await app.call('connections/copy', { id })).title, /needs its password/, 'it was forgotten');
    assert.equal(read(), '');
    assert.deepEqual(await app.call('connections/address', { id }), { address: bare });
    assert.match((await app.call('connections/address', { id: 'nope' })).title, /doesn't exist/);
    const all = said.join('\n');
    for (const form of [password, JSON.stringify(password).slice(1, -1), encodeURIComponent(password)]) assert.ok(!all.includes(form));
  } finally { await app.stop(); await db.stop(); }
});

test('the real Windows clipboard gets the text, keeps it out of its history, and is cleared, also after a crash', { skip: !REAL }, async (t) => {
  const text = 'mongodb://boss:p%40ss-é@shop.example/?authSource=admin&tls=true';
  const clipboard = new Clipboard();
  const begun = Date.now();
  await clipboard.copy(text);
  t.diagnostic(`Copying took ${Date.now() - begun} ms`);
  assert.equal(readClipboard(), text);
  const kinds = clipboardKinds();
  for (const kind of ['ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard']) assert.ok(kinds.includes(kind), kind);
  await clipboard.clear();
  assert.equal(readClipboard(), '');
  await clipboard.copy(text);
  writeClipboard('something newer');
  await clipboard.clear();
  assert.equal(readClipboard(), 'something newer');

  const file = pathToFileURL(path.join(import.meta.dirname, '../../src/servers/clipboard.js')).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { Clipboard } = await import('${file}'); await new Clipboard().copy('${text}'); console.log('copied'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((done) => { child.stdout.once('data', done); });
  assert.equal(readClipboard(), text);
  child.kill('SIGKILL');
  await waitFor(() => readClipboard() === '', 'the clipboard to be cleared after a crash');
});
