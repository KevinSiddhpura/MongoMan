// Starts throwaway mongod processes on spare ports with temporary data folders.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { MongoClient } from 'mongodb';

function findMongod() {
  if (process.env.MONGOD) return process.env.MONGOD;
  const root = 'C:/Program Files/MongoDB/Server';
  if (fs.existsSync(root)) {
    for (const v of fs.readdirSync(root).sort().reverse()) {
      const exe = path.join(root, v, 'bin', 'mongod.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return 'mongod';
}

const [, major, minor] = /v(\d+)\.(\d+)/.exec(spawnSync(findMongod(), ['--version'], { windowsHide: true }).stdout?.toString() ?? '') ?? [0, 99, 0];
/** Whether the servers in these tests are at least this version. Older ones don't have everything. */
export const since = (a, b = 0) => Number(major) > a || (Number(major) === a && Number(minor) >= b);

export const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
export const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mongoman-test-'));

export async function startMongod({ replSet, args = [], initiate = true } = {}) {
  const port = await freePort();
  const dir = tempDir();
  let output = '';
  const child = spawn(findMongod(), ['--port', port, '--dbpath', dir, '--bind_ip', '127.0.0.1', '--wiredTigerCacheSizeGB', '0.25', ...(replSet ? ['--replSet', replSet] : []), ...args].map(String), { windowsHide: true });
  child.stdout.on('data', (d) => { output = (output + d).slice(-4000); });
  const addr = `127.0.0.1:${port}`;
  const admin = new MongoClient(`mongodb://${addr}/?directConnection=true`, { serverSelectionTimeoutMS: 30000 });
  try { await admin.connect(); } catch (err) { child.kill(); throw new Error(`mongod did not start: ${err.message}\n${output}`); }
  if (replSet && initiate) {
    await admin.db('admin').command({ replSetInitiate: { _id: replSet, members: [{ _id: 0, host: addr }] } });
    while (!(await admin.db('admin').command({ hello: 1 })).isWritablePrimary) await new Promise((r) => setTimeout(r, 100));
  }
  return {
    port, addr, client: admin,
    uri: replSet ? `mongodb://${addr}/?replicaSet=${replSet}` : `mongodb://${addr}/`,
    async stop() {
      await admin.close().catch(() => {});
      const exited = new Promise((r) => child.once('exit', r));
      child.kill();
      await exited;
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    },
  };
}

export async function waitFor(fn, what, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error(`Timed out waiting for ${what}`);
}

/** A door to a server that, like many Docker setups, announces an address nobody outside can reach. */
export async function hiddenBehindProxy(server) {
  const real = Buffer.from(server.addr);
  const announced = Buffer.from(server.addr.replace('127.0.0.1', '127.0.0.9')); // same length, nothing listens there
  const sockets = new Set();
  const proxy = net.createServer((client) => {
    const upstream = net.connect(server.port, '127.0.0.1');
    for (const s of [client, upstream]) { sockets.add(s); s.on('error', () => {}); s.on('close', () => { client.destroy(); upstream.destroy(); }); }
    client.pipe(upstream);
    upstream.on('data', (chunk) => {
      const out = Buffer.from(chunk);
      for (let i = out.indexOf(real); i >= 0; i = out.indexOf(real, i + 1)) announced.copy(out, i);
      client.write(out);
    });
  });
  const port = await freePort();
  await new Promise((r) => proxy.listen(port, '127.0.0.1', r));
  return { addr: `127.0.0.1:${port}`, stop: () => { for (const s of sockets) s.destroy(); return new Promise((r) => proxy.close(r)); } };
}
