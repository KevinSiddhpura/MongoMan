import { sameDeployment } from '../shared/connection.js';
import { listCollections, listDatabases, nsOf, targetNs } from '../shared/inventory.js';
import { get } from '../shared/bson.js';

export const validDbName = (db) => typeof db === 'string' && db !== '' && !/[/\\. "$*<>:|?\0]/.test(db) && Buffer.byteLength(db) <= 63 && !['admin', 'local', 'config'].includes(db);

const major = (v) => { const [a, b] = v.split('.').map(Number); return a * 100 + b; };
const covers = (r, db, coll) => r.anyResource || (r.db !== undefined && (r.db === '' || r.db === db) && (r.collection === '' || r.collection === coll));

/** Returns (db, collection, actions) => missing actions, or null when it can't be determined. */
async function privilegeTest(client) {
  try {
    const { authInfo } = await client.db('admin').command({ connectionStatus: 1, showPrivileges: true });
    if (!authInfo.authenticatedUsers.length) return () => [];
    const privileges = authInfo.authenticatedUserPrivileges ?? [];
    return (db, coll, actions) => actions.filter((action) =>
      !privileges.some((p) => covers(p.resource, db, coll) && (p.actions.includes(action) || p.actions.includes('anyAction'))));
  } catch {
    return null;
  }
}

/**
 * Check a move and work out what would happen to each item.
 * @returns {{checks: {level: 'block'|'warn'|'info'|'ok', title: string, detail: string, fix: string}[], plan: object[]}}
 */
export async function examine({ source, target, items, live = false, clash = 'ask' }) {
  const checks = [];
  const add = (level, title, detail = '', fix = '') => checks.push({ level, title, detail, fix });
  const s = source.info;
  const t = target.info;

  if (sameDeployment(s, t)) {
    add('block', 'Source and target are the same server', 'Copying a server onto itself could destroy your data.', 'Go back and change one of the two addresses.');
    return { checks, plan: [] };
  }
  if (!t.writable) {
    add('block', 'The target is read-only', 'You\'re connected to a replica set secondary, which can\'t accept writes.', 'Connect to the primary, or use an address that lists the whole replica set.');
  }
  if (major(t.version) < major(s.version)) {
    add('warn', `The target is older (${t.version}) than the source (${s.version})`, 'Data copies fine, but newer index types or collection options may be refused.', 'Upgrade the target first if you can.');
  } else {
    add('ok', `Versions are fine (${s.version} to ${t.version})`);
  }

  const canLive = s.type !== 'standalone';
  if (canLive) add('ok', 'Live sync is available', 'Your app can keep writing to the source during the copy.');
  else {
    add(live ? 'block' : 'info', 'Live sync isn\'t available for this source',
      'It\'s a standalone server, and MongoDB only reports live changes from a replica set or sharded cluster.',
      'Stop your app from writing during the copy. Or turn the server into a one-member replica set: start it with --replSet rs0, then run rs.initiate().');
  }

  const [canRead, canWrite] = await Promise.all([privilegeTest(source.client), privilegeTest(target.client)]);
  if (!canRead || !canWrite) add('warn', 'Permissions couldn\'t be checked', '', 'The copy will stop with a clear message if a permission is missing.');
  const missingRead = new Set();
  const missingWrite = new Set();
  for (const c of items) {
    for (const a of canRead?.(c.db, c.name, live ? ['find', 'listIndexes', 'changeStream'] : ['find', 'listIndexes']) ?? []) missingRead.add(`${a} on ${c.db}`);
    const needs = ['insert', 'createCollection', 'createIndex', 'collMod'];
    if (live) needs.push('update', 'remove');
    if (clash === 'replace') needs.push('dropCollection');
    for (const a of canWrite?.(c.toDb ?? c.db, c.name, needs) ?? []) missingWrite.add(`${a} on ${c.toDb ?? c.db}`);
  }
  const itemDbs = [...new Set(items.map((c) => c.db))];
  if (live && itemDbs.length > 1) for (const a of canRead?.('', '', ['changeStream']) ?? []) missingRead.add(`${a} on all databases`);
  if (missingRead.size) add('block', 'The source user is missing permissions', [...missingRead].join(', '), live && itemDbs.length > 1 ? 'Give it the readAnyDatabase role.' : 'Give it the read role on those databases.');
  if (missingWrite.size) add('block', 'The target user is missing permissions', [...missingWrite].join(', '), 'Give it the readWrite role on those databases.');
  if (canRead && canWrite && !missingRead.size && !missingWrite.size) add('ok', 'Permissions are fine');

  const targetDbs = await listDatabases(target.client);
  const toDbs = [...new Set(items.map((c) => c.toDb ?? c.db))];
  for (const db of toDbs) {
    if (!validDbName(db)) {
      add('block', `"${db}" can't be used as a database name`, 'Names can\'t be empty, longer than 63 characters, or contain spaces, dots, slashes or symbols like $ * < > : | ?', 'Pick another name.');
    }
    const twin = [...targetDbs, ...toDbs].find((d) => d !== db && d.toLowerCase() === db.toLowerCase());
    if (twin) add('block', `Database "${db}" clashes with "${twin}" on the target`, 'MongoDB doesn\'t allow two database names that differ only in upper and lower case.', 'Give one of them a different name.');
  }
  const existing = new Set();
  for (const db of toDbs.filter((d) => targetDbs.includes(d))) for (const c of await listCollections(target.client, db)) existing.add(nsOf(c));

  const seen = new Set();
  const doubled = items.map(targetNs).filter((ns) => seen.size === seen.add(ns).size);
  if (doubled.length) add('block', 'Two collections would end up with the same name', doubled.join(', '), 'Give one of the databases a different new name.');

  const plan = items.map((c) => ({
    db: c.db, to: targetNs(c), name: c.name, type: c.type, count: c.count, size: c.size,
    action: !existing.has(targetNs(c)) ? 'create' : clash === 'replace' ? 'replace' : clash === 'skip' ? 'skip' : 'ask',
  }));
  const clashes = plan.filter((p) => p.action !== 'create');
  if (clashes.length) {
    add('warn', `${clashes.length} ${clashes.length === 1 ? 'name already exists' : 'names already exist'} on the target`,
      clashes.slice(0, 8).map((p) => p.to).join(', ') + (clashes.length > 8 ? ', …' : ''), 'You choose whether to skip or replace them. Nothing is replaced without your confirmation.');
  } else add('ok', 'No name clashes on the target');

  const encrypted = items.filter((c) => get(c.options, 'encryptedFields'));
  if (encrypted.length) add('block', 'Some collections use Queryable Encryption', encrypted.map(nsOf).join(', '), 'This app can\'t copy those. Leave them out.');
  const series = items.filter((c) => c.type === 'timeseries');
  if (live && series.length) add('warn', 'Time-series collections won\'t be kept in sync', `${series.map(nsOf).join(', ')}: MongoDB doesn't report live changes for these, so they are copied once.`, 'Stop writing to them before you start.');

  const need = items.reduce((n, c) => n + (c.size ?? 0), 0);
  try {
    const st = await target.client.db(toDbs[0] || 'admin').command({ dbStats: 1 });
    const free = Number(st.fsTotalSize) - Number(st.fsUsedSize);
    if (free > 0 && free < need * 1.2) add('warn', 'The target may run out of disk space', `About ${Math.round(need / 1e6)} MB of data, with ${Math.round(free / 1e6)} MB free.`, 'Free up space on the target. MongoDB compresses data, so it may still fit.');
  } catch { /* not reported on every deployment */ }

  add('info', 'Not part of a move: users, roles and sharding settings', s.atlas ? 'Atlas Search indexes, triggers and other Atlas settings aren\'t copied either.' : '', 'After the move, copy the logins under Move, Users and roles. Set up the rest on the target yourself.');
  return { checks, plan };
}
