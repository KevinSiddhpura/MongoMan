import { decode, get } from './bson.js';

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
    names = (await client.db('admin').command({ listDatabases: 1, nameOnly: true })).databases.map((d) => d.name);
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
  const all = (await pool(dbs, 4, (db) => listCollections(client, db))).flat();
  await pool(all, 8, async (c) => {
    c.count = null;
    c.size = null;
    c.indexes = [];
    if (c.type === 'view') return;
    const coll = client.db(c.db).collection(c.name);
    c.indexes = await listIndexes(client, c.db, c.name);
    try {
      const stats = await coll.aggregate([{ $collStats: { storageStats: {} } }], { readConcern: { level: 'local' } }).toArray();
      c.size = stats.reduce((n, s) => n + Number(s.storageStats?.size ?? 0), 0);
    } catch { /* needs a privilege the user may lack; the size is only informative */ }
    if (c.type !== 'timeseries') c.count = await coll.estimatedDocumentCount().catch(() => null);
  });
  return all.sort((a, b) => (nsOf(a) < nsOf(b) ? -1 : 1));
}
