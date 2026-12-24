// Shared by the test files. Each file runs in its own process with its own servers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, beforeEach } from 'node:test';
import { connect } from '../../src/shared/connection.js';
import { inventory } from '../../src/shared/inventory.js';
import { Job } from '../../src/move/job.js';
import { Store } from '../../src/move/store.js';
import { startMongod, tempDir, waitFor } from './harness.js';

export let rs, solo, dst, store, dir;
export const open = [];
before(async () => {
  [rs, solo, dst] = await Promise.all([startMongod({ replSet: 'src' }), startMongod(), startMongod({ replSet: 'dst' })]);
  dir = tempDir();
  store = new Store(dir);
});
after(async () => {
  await Promise.all(open.map((c) => c.client.close()));
  await Promise.all([rs, solo, dst].map((s) => s?.stop()));
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const s of [rs, solo, dst]) for (const { name } of (await s.client.db().admin().listDatabases()).databases) {
    if (!['admin', 'local', 'config'].includes(name)) await s.client.db(name).dropDatabase();
  }
});
export async function link(server, role) { const c = await connect(server.uri, { role }); open.push(c); return c; }
export async function make(from, opts = {}) {
  const source = await link(from, 'source');
  const target = await link(dst, 'target');
  const items = (await inventory(source.client)).filter(opts.only ?? (() => true));
  return Job.create({ store, source, target, items, live: false, clash: 'ask', ...opts });
}
export async function finished(job, status = 'copied') {
  await job.done;
  assert.equal(job.state.status, status, JSON.stringify(job.state.error));
}
export async function verified(job, mode = 'full') {
  job.startVerify(mode); await job.verifying;
  assert.equal(job.state.verify.status, 'done', job.state.verify.error);
  return job.state.verify.report;
}
export const problems = (r) => r.results.flatMap((x) => x.problems.map((p) => `${x.ns}: ${p}`));

/** Wait for live sync, failing at once if the job stops instead. */
export async function syncing(job) {
  await waitFor(() => job.state.status !== 'copying' && job.state.status !== 'indexing', 'live sync', 45000);
  assert.equal(job.state.status, 'syncing', JSON.stringify(job.state.error));
}
