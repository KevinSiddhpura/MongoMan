import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { examine } from '../../src/move/check.js';
import { connect, scrub } from '../../src/shared/connection.js';
import { inventory } from '../../src/shared/inventory.js';
import { Job } from '../../src/move/job.js';
import { hiddenBehindProxy, startMongod } from '../helpers/harness.js';
import { finished, link, open, rs, store } from '../helpers/setup.js';

test('connection problems are explained', async () => {
  const hidden = await hiddenBehindProxy(rs);
  const uninit = await startMongod({ replSet: 'later', initiate: false });
  const auth = await startMongod({ args: ['--auth'] });
  try {
    const fail = (uri) => connect(uri, { role: 'source' }).then((c) => { open.push(c); assert.fail('connected'); }, (e) => e);
    const h = await fail(`mongodb://${hidden.addr}/?replicaSet=src`);
    assert.match(h.title, /addresses this PC can't reach/); assert.equal(h.direct, hidden.addr);
    const d = await connect(`mongodb://${hidden.addr}/?replicaSet=src`, { role: 'source', direct: h.direct }); open.push(d);
    assert.equal(d.info.type, 'replicaSet');
    const [wrong, later, nobody, nonsense] = await Promise.all([
      fail(`mongodb://${rs.addr}/?replicaSet=wrong`), fail(`mongodb://${uninit.addr}/?replicaSet=later`),
      fail('mongodb://127.0.0.1:1/'), fail('nonsense'),
    ]);
    assert.match(wrong.fix, /replicaSet=src/);
    assert.match(later.title, /never set up/);
    assert.match(nobody.title, /Nothing is listening/);
    assert.match(nonsense.title, /isn't a valid/);
    await auth.client.db('admin').command({ createUser: 'root', pwd: 'hunter2pw', roles: ['root'] });
    await auth.client.close();
    const bad = await fail(`mongodb://root:wrongpw@${auth.addr}/`);
    assert.match(bad.title, /username or password/); assert.ok(!JSON.stringify(bad).includes('wrongpw'));
    const root = await connect(`mongodb://root:hunter2pw@${auth.addr}/`, { role: 'target' }); open.push(root);
    await root.client.db('admin').command({ createUser: 'reader', pwd: 'r', roles: [{ role: 'read', db: 'p' }] });
    await rs.client.db('p').collection('c').insertOne({ a: 1 });
    const source = await link(rs, 'source');
    const target = await connect(`mongodb://reader:r@${auth.addr}/`, { role: 'target' }); open.push(target);
    const items = await inventory(source.client);
    assert.ok((await examine({ source, target, items })).checks.some((c) => c.level === 'block' && /target user is missing/.test(c.title)));
    const ok = await examine({ source, target: root, items });
    assert.ok(!ok.checks.some((c) => c.level === 'block'), JSON.stringify(ok.checks));
    const job = await Job.create({ store, source, target: root, items, clash: 'ask' });
    job.start(); await finished(job);
    assert.ok(!fs.readFileSync(store.file(job.state.id), 'utf8').includes('hunter2pw'));
  } finally { await Promise.all([hidden.stop(), uninit.stop(), auth.stop()]); }
  assert.equal(scrub('x mongodb://a:b@h/ b', 'mongodb://a:b@h/').includes(':b@'), false);
});
