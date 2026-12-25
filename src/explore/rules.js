// The rules a collection sets for its documents (MongoDB calls this schema validation).
import { decode, get, keysOf, packId } from '../shared/bson.js';
import { Problem } from '../shared/connection.js';
import { isObject, readObject, write } from '../shared/text.js';
import { at, bytes, needCollection, place, plainly, SAFE } from './explore.js';

const LONG = 30_000;
const SAMPLE = 1000;
const LEVELS = ['strict', 'moderate'];
const ACTIONS = ['error', 'warn', 'errorAndLog'];

async function current(link, { db, name }) {
  place(db, name);
  const [found] = await link.client.db(db).listCollections({ name }, { raw: true }).toArray();
  if (!found) throw new Problem('That collection doesn\'t exist any more');
  const options = get(decode(bytes(found)).doc, 'options') ?? {}; // Decoded here to keep the order of the fields.
  const validator = get(options, 'validator');
  return { text: validator && keysOf(validator).length ? write(validator) : '', level: get(options, 'validationLevel') ?? 'strict', action: get(options, 'validationAction') ?? 'error' };
}
export const getRules = (link, q) => plainly(() => current(link, q));

/** How many documents break the rules as they're written now, and a few of them. */
export const checkRules = (link, q) => plainly(async () => {
  const rules = readObject(q.text, 'The rules');
  if (!keysOf(rules).length) return { count: 0, examples: [] };
  const broken = { $nor: [rules] };
  const examples = (await at(link, q).find(broken, { projection: { _id: 1 }, limit: 5, maxTimeMS: LONG, raw: true }).toArray()).map((d) => { const _id = get(decode(bytes(d)).doc, '_id'); return { id: packId(_id), text: write(_id) }; });
  let count = examples.length;
  if (count === 5) try { count = await at(link, q).countDocuments(broken, { maxTimeMS: LONG }); } catch (e) { if (e.code !== 50) throw e; count = null; }
  return { count, examples };
});

/** `was` is what the page started from, so somebody else's change isn't lost. */
export const saveRules = (link, q) => plainly(async () => {
  await needCollection(link, q);
  const rules = readObject(q.text, 'The rules');
  if (!LEVELS.includes(q.level) || !ACTIONS.includes(q.action)) throw new Problem('Choose what the rules apply to, and what happens');
  if (JSON.stringify(await current(link, q)) !== JSON.stringify(q.was)) throw new Problem('Someone else changed these rules', 'Yours weren\'t saved, so theirs aren\'t lost.', 'Open this tab again to see the new ones.');
  await link.client.db(q.db).command({ collMod: q.name, validator: rules, validationLevel: q.level, validationAction: q.action, ...SAFE });
  return current(link, q);
});

const TYPES = { Int32: 'int', Double: 'double', Long: 'long', Decimal128: 'decimal', ObjectId: 'objectId', Binary: 'binData', Timestamp: 'timestamp', BSONRegExp: 'regex', MinKey: 'minKey', MaxKey: 'maxKey', Code: 'javascript', BSONSymbol: 'symbol' };
const NUMBERS = ['int', 'long', 'double', 'decimal'];
const typeOf = (v) => (v === null || v === undefined ? 'null' : Array.isArray(v) ? 'array' : v instanceof Date ? 'date' : typeof v === 'string' ? 'string' : typeof v === 'boolean' ? 'bool' : TYPES[v._bsontype] ?? (isObject(v) ? 'object' : null));
/** Rules that the documents here already follow, as a start. Only the outer fields, from a sample. */
export const suggestRules = (link, q) => plainly(async () => {
  const found = new Map();
  let total = 0;
  const cursor = at(link, q).aggregate([{ $sample: { size: SAMPLE } }], { raw: true, maxTimeMS: LONG, allowDiskUse: true });
  try {
    for await (const raw of cursor) {
      const { doc } = decode(bytes(raw));
      total++;
      for (const key of keysOf(doc)) {
        const f = found.get(key) ?? { seen: 0, types: new Set() };
        found.set(key, f);
        f.seen++;
        f.types.add(typeOf(get(doc, key)));
      }
    }
  } finally { await cursor.close(); }
  if (!total) throw new Problem('This collection is empty', 'There are no documents to learn from.', 'Add a few first, or write the rules yourself.');
  if (found.size > 200) throw new Problem('These documents have too many different fields', '', 'Write the rules yourself.');
  const properties = new Map();
  for (const [key, { types }] of found) {
    if (types.has(null)) continue;
    // An app may well save 5 one day and 5.5 the next.
    const list = [...new Set([...types].map((t) => (NUMBERS.includes(t) ? 'number' : t)))].sort();
    properties.set(key, { bsonType: list.length === 1 ? list[0] : list });
  }
  const required = [...found].filter(([key, f]) => f.seen === total && key !== '_id').map(([key]) => key);
  return { sampled: total, text: write({ $jsonSchema: { bsonType: 'object', ...(required.length ? { required } : {}), properties } }) };
});
