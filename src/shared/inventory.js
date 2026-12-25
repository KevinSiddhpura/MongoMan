import { decode, get } from './bson.js';
import { twice } from './connection.js';

const SYSTEM_DBS = new Set(['admin', 'local', 'config']);
export const nsOf = (item) => `${item.db}.${item.name}`;
/** Where an item goes on the target; its database may be renamed on the way. */
export const targetNs = (item) => `${item.toDb ?? item.db}.${item.name}`;

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i], i); }
  }));
  return results;
}
export { pool };

const rawList = async (cursor) => (await cursor.toArray()).map((d) => (Buffer.isBuffer(d) || d instanceof Uint8Array ? decode(d).doc : d));

export async function listDatabases(client) {
  let names;
  try {
    names = (await twice(() => client.db('admin').command({ listDatabases: 1, nameOnly: true }))).databases.map((d) => d.name);
  } catch (err) {
    if (err.code !== 13) throw err;
    names = [];
  }
  if (!names.length && client.options.dbName && client.options.dbName !== 'test') names = [client.options.dbName];
  return names.filter((n) => !SYSTEM_DBS.has(n)).sort();
}

export async function listIndexes(client, db, name) {
  const list = await rawList(client.db(db).collection(name).listIndexes({ raw: true }));
  return list.filter((ix) => get(ix, 'name') !== '_id_' && !get(ix, 'clustered'));
}

export async function listCollections(client, db) {
  const list = await rawList(client.db(db).listCollections({}, { raw: true }));
  return list.map((c) => ({ db, name: get(c, 'name'), type: get(c, 'type') ?? 'collection', options: get(c, 'options') ?? {} }))
    .filter((c) => !c.name.startsWith('system.'));
}

/** Every user collection and view, with options, indexes, document count and size. */
export async function inventory(client) {
  const dbs = await listDatabases(client);
  const all = (await pool(dbs, 8, (db) => listCollections(client, db))).flat();
  await pool(all, 8, async (c) => {
    c.count = null;
    c.size = null;
    c.indexes = [];
    if (c.type === 'view') return;
    const coll = client.db(c.db).collection(c.name);
    // Asked at the same time, because a server far away takes a while for every answer.
    const [indexes, stats] = await Promise.all([
      listIndexes(client, c.db, c.name),
      coll.aggregate([{ $collStats: { storageStats: {} } }], { readConcern: { level: 'local' } }).toArray().catch(() => null), // Needs a privilege the user may lack.
    ]);
    const total = (key) => stats.reduce((n, s) => n + Number(s.storageStats?.[key] ?? 0), 0);
    c.indexes = indexes;
    if (stats) c.size = total('size');
    if (c.type !== 'timeseries') c.count = stats?.length && stats.every((s) => s.storageStats?.count != null) ? total('count') : await coll.estimatedDocumentCount().catch(() => null);
  });
  return all.sort((a, b) => (nsOf(a) < nsOf(b) ? -1 : 1));
}
