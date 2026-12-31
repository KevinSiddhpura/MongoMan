import { num, size } from '@/lib/format';

/** Extended JSON such as {"$oid": "…"} as something readable. Returns null for ordinary objects. */
function special(v) {
  const [key, x] = Object.entries(v)[0] ?? [];
  switch (key) {
    case '$oid': return ['id', x];
    case '$date': { const d = new Date(typeof x === 'string' ? x : Number(x.$numberLong)); return ['date', Number.isNaN(d.getTime()) ? String(x.$numberLong ?? x) : d.toISOString().replace('T', ' ').replace(/(\.000)?Z$/, ' UTC')]; }
    case '$numberInt': case '$numberLong': case '$numberDouble': case '$numberDecimal': return ['number', x];
    case '$binary': return ['other', `Binary, ${size(Math.floor((x.base64.length * 3) / 4))}`];
    case '$regularExpression': return ['other', `/${x.pattern}/${x.options}`];
    case '$timestamp': return ['other', `Timestamp ${x.t}, ${x.i}`];
    case '$minKey': case '$maxKey': return ['other', key === '$minKey' ? 'Lowest value' : 'Highest value'];
    case '$undefined': return ['other', 'undefined'];
    default: return null;
  }
}
/** [kind, text] for a single value, or null for lists and objects. */
export function single(v) {
  if (v === null) return ['empty', 'null'];
  if (typeof v === 'string') return ['text', v];
  if (typeof v === 'number') return ['number', String(v)];
  if (typeof v === 'boolean') return ['flag', String(v)];
  return Array.isArray(v) ? null : special(v);
}
/** What a value is sorted by. Lists and objects go by how much is in them. */
export function sortValue(v) {
  if (v == null || typeof v !== 'object') return v;
  const [kind, text] = single(v) ?? [];
  if (!kind) return Object.keys(v).length;
  if (kind === 'date') { const at = v.$date; return new Date(typeof at === 'string' ? at : Number(at.$numberLong)); }
  if (kind !== 'number') return text;
  // A long number keeps every digit.
  return /^-?\d+$/.test(text) && !Number.isSafeInteger(Number(text)) ? BigInt(text) : Number(text);
}
/** One colour for each kind of value, wherever data is shown. `name` and `mark` are the field names and brackets in code. */
export const COLOUR = { text: 'text-from', number: 'text-to tabular-nums', flag: 'text-violet', id: 'text-teal', date: 'text-good', other: 'text-rose', empty: 'text-muted-foreground', name: 'text-foreground', mark: 'text-muted-foreground', plain: 'text-foreground' };
const ROW = 'grid grid-cols-[minmax(7rem,15rem)_minmax(0,1fr)] gap-6 py-1.5';
export const describe = (v) => (Array.isArray(v) ? `List of ${num(v.length)}` : `${num(Object.keys(v).length)} ${Object.keys(v).length === 1 ? 'field' : 'fields'}`);

function Line({ name, value, depth }) {
  const one = single(value);
  const label = <span className="font-medium break-words">{name}</span>;
  if (one) return <div className={ROW}>{label}<span className={`wrap-anywhere whitespace-pre-wrap ${COLOUR[one[0]]}`}>{one[1] === '' ? <span className="text-muted-foreground">Empty text</span> : one[1].length > 2000 ? `${one[1].slice(0, 2000)}…` : one[1]}</span></div>;
  const entries = Object.entries(value);
  if (!entries.length) return <div className={ROW}>{label}<span className="text-muted-foreground">{Array.isArray(value) ? 'Empty list' : 'Empty object'}</span></div>;
  return (
    <details open={depth < 1 && entries.length <= 6}>
      <summary className="rounded-sm py-1.5 hover:bg-muted">{label}<span className="ml-3 text-sm text-muted-foreground">{describe(value)}</span></summary>
      <div className="mb-2 ml-1.5 divide-y divide-border/60 border-l pl-5"><Lines value={value} depth={depth + 1} /></div>
    </details>
  );
}
export function Lines({ value, depth = 0 }) {
  const entries = Object.entries(value);
  return <>{entries.slice(0, 200).map(([k, v]) => <Line key={k} name={Array.isArray(value) ? Number(k) + 1 : k} value={v} depth={depth} />)}{entries.length > 200 && <p className="text-sm text-muted-foreground">And {num(entries.length - 200)} more. Press Edit or Copy to see everything.</p>}</>;
}

/** The names of the fields in these documents, for suggestions. */
export function names(docs) {
  const found = new Set();
  const look = (v, path, depth) => { for (const [k, x] of Object.entries(v)) { const p = path ? `${path}.${k}` : k; found.add(p); if (depth < 3 && x && typeof x === 'object' && !Array.isArray(x) && !single(x)) look(x, p, depth + 1); } };
  for (const d of docs) look(d, '', 0);
  return [...found].slice(0, 200);
}
