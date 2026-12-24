import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { connect } from '../../src/shared/connection.js';
import { copyPeople, listPeople } from '../../src/servers/people.js';
import { startMongod } from '../helpers/harness.js';

let a; let b; let from; let to;
const open = [];
const as = async (server, user, pwd, authSource = 'admin') => { const l = await connect(`mongodb://${user}:${encodeURIComponent(pwd)}@${server.addr}/?authSource=${authSource}`, {}); open.push(l); return l; };
before(async () => {
  // Both servers ask for a login. The first user can be made from this computer without one.
  [a, b] = await Promise.all([startMongod({ args: ['--auth'] }), startMongod({ args: ['--auth'] })]);
  for (const s of [a, b]) await s.client.db('admin').command({ createUser: 'boss', pwd: 'boss', roles: ['root'] });
  [from, to] = await Promise.all([as(a, 'boss', 'boss'), as(b, 'boss', 'boss')]);
  const shop = from.client.db('shop');
  await shop.command({ createRole: 'reader', privileges: [{ resource: { db: 'shop', collection: 'orders' }, actions: ['find'] }], roles: [] });
  await shop.command({ createRole: 'clerk', privileges: [], roles: ['reader'] });
  await shop.command({ createUser: 'asha', pwd: 'p@ss:1', roles: ['clerk', { role: 'read', db: 'blog' }] });
  await from.client.db('admin').command({ createUser: 'ravi', pwd: 'secret2', roles: [{ role: 'readWrite', db: 'shop' }], customData: { team: 'web' } });
  await from.client.db('admin').command({ createUser: 'zoe', pwd: 'secret3', roles: [{ role: 'read', db: 'shop' }], authenticationRestrictions: [{ clientSource: ['127.0.0.1'] }] });
  await from.client.db('admin').command({ createUser: 'weak', pwd: 'weak', roles: ['readAnyDatabase'] });
  await from.client.db('admin').command({ createRole: 'viewer', privileges: [{ resource: { db: '', collection: '' }, actions: ['viewUser', 'viewRole'] }, { resource: { cluster: true }, actions: ['listDatabases', 'viewUser', 'viewRole'] }], roles: [] });
  await from.client.db('admin').command({ createUser: 'manager', pwd: 'manager', roles: ['viewer'] });
  await to.client.db('admin').command({ createUser: 'helper', pwd: 'helper', roles: ['userAdminAnyDatabase'] });
  await to.client.db('admin').command({ createUser: 'restorer', pwd: 'restorer', roles: ['restore', 'userAdminAnyDatabase'] });
});
after(async () => { await Promise.all(open.map((l) => l.client.close())); await Promise.all([a, b].map((s) => s?.stop())); });

test('users keep their password, and bring the roles they need, to a renamed database', async () => {
  const rename = { shop: 'shop2' };
  const list = await listPeople(from, to, rename);
  assert.equal(list.secret, true);
  assert.doesNotMatch(JSON.stringify(list), /storedKey|SCRAM|salt/);
  assert.equal(list.users.find((u) => u.user === 'boss').there, true);
  const asha = list.users.find((u) => u.user === 'asha');
  assert.deepEqual([asha.id, asha.before, asha.brings.sort()], ['shop2.asha', 'shop', ['shop2.clerk', 'shop2.reader']]);
  const done = await copyPeople(from, await as(b, 'restorer', 'restorer'), { users: ['shop2.asha', 'admin.ravi', 'admin.boss'], rename });
  assert.deepEqual([done.users.sort(), done.roles], [['admin.ravi', 'shop2.asha'], ['shop2.reader', 'shop2.clerk']]);
  await to.client.db('shop2').collection('orders').insertOne({ n: 1 });
  const login = await as(b, 'asha', 'p@ss:1', 'shop2');
  assert.equal(await login.client.db('shop2').collection('orders').countDocuments({}, {}), 1);
  await assert.rejects(() => login.client.db('shop2').collection('orders').insertOne({}), { code: 13 });
  await assert.rejects(() => as(b, 'asha', 'wrong', 'shop2'), { title: /Wrong username/ });
  assert.deepEqual((await to.client.db('admin').listCollections({ name: 'tempusers' }).toArray()), [], 'nothing is left behind');
  assert.ok((await listPeople(from, to, rename)).users.find((u) => u.user === 'asha').there);
});

test('without the right to read passwords, a new one is needed', async () => {
  const manager = await as(a, 'manager', 'manager');
  const helper = await as(b, 'helper', 'helper');
  assert.equal((await listPeople(manager, helper)).secret, false);
  await assert.rejects(() => copyPeople(manager, helper, { users: ['admin.zoe'] }), { title: /zoe needs a new password/ });
  assert.deepEqual((await copyPeople(manager, helper, { users: ['admin.zoe'], passwords: { 'admin.zoe': 'brand new' } })).users, ['admin.zoe']);
  await as(b, 'zoe', 'brand new');
  const { users: [zoe] } = await to.client.db('admin').command({ usersInfo: 'zoe', showAuthenticationRestrictions: true });
  assert.deepEqual(zoe.authenticationRestrictions, [{ clientSource: ['127.0.0.1'] }], 'where zoe may log in from is kept');
  await assert.rejects(() => copyPeople(from, helper, { users: ['admin.weak'] }), { title: /isn't allowed to add users/, fix: /new password/ });
  await assert.rejects(async () => listPeople(await as(a, 'weak', 'weak'), to), { title: /isn't allowed to see the users/ });
  await assert.rejects(() => listPeople(from, from), { title: /same server/ });
  await assert.rejects(() => listPeople(from, to, { admin: 'x' }), { title: /that name/ });
  await assert.rejects(() => copyPeople(from, to, { users: ['admin.zoe'] }), { title: /nobody to copy/ });
});
