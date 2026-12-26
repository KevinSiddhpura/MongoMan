// What the source gained since a move started. A move copies what was chosen, so none of this is on the target.
import { canonical, get } from '../shared/bson.js';
import { listCollections, listDatabases, listIndexes, nsOf, pool } from '../shared/inventory.js';

export const sorted = (o) => canonical(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))));
const dbOf = (ns) => ns.slice(0, ns.indexOf('.')); // Only the name of a collection can have dots.
export const indexName = (ix) => get(ix, 'name');

function indexText(ix) {
  const entries = (ix instanceof Map ? [...ix] : Object.entries(ix)).filter(([k]) => !['v', 'ns', 'background'].includes(k))
    .map(([k, v]) => [k, k === 'collation' ? Object.fromEntries(Object.entries(v).filter(([c]) => c !== 'version')) : v]);
  return sorted(Object.fromEntries(entries));
}

/** The names of indexes that the target doesn't have, or has with other settings. */
export function lackingIndexes(source, target) {
  const have = new Map(target.map((ix) => [indexName(ix), indexText(ix)]));
  return source.filter((ix) => have.get(indexName(ix)) !== indexText(ix)).map(indexName);
}

/** Every collection on the source, by its full name. */
export const sourceNames = async (client) => (await pool(await listDatabases(client), 8, (db) => listCollections(client, db))).flat().map(nsOf);

/**
 * Collections on the source that this move doesn't have: `added` since it started, and `leftOut` on purpose.
 * A move from an older version didn't save what was left out, so there everything counts as added.
 */
export async function otherCollections(job) {
  const { items, skipped, leftOut = [] } = job.state;
  const chosen = new Set([...items.map(nsOf), ...skipped]);
  const left = new Set(leftOut);
  const dbs = new Set([...chosen].map(dbOf));
  // A new database only belongs to a move that had all of them.
  const whole = job.state.leftOut && leftOut.every((ns) => dbs.has(dbOf(ns)));
  const look = (await listDatabases(job.source.client)).filter((db) => whole || dbs.has(db));
  const others = (await pool(look, 8, (db) => listCollections(job.source.client, db))).flat().map(nsOf).filter((ns) => !chosen.has(ns));
  return { added: others.filter((ns) => !left.has(ns)), leftOut: others.filter((ns) => left.has(ns)) };
}

/** What would be missing on the target if the move finished now. */
export async function missingNow(job) {
  const [{ added }, indexes] = await Promise.all([otherCollections(job), pool(job.state.items.filter((it) => it.type !== 'view'), 8, async (it) => {
    const [source, target] = await Promise.all([listIndexes(job.source.client, it.db, it.name), listIndexes(job.target.client, it.toDb, it.name)]);
    return { ns: nsOf(it), names: lackingIndexes(source, target) };
  })]);
  return { collections: added, indexes: indexes.filter((x) => x.names.length) };
}
