// Putting rows in order. No browser needed, so the tests can use it too.
const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const missing = (v) => v == null || v === '' || Number.isNaN(v) || (v instanceof Date && Number.isNaN(v.getTime()));
/** Numbers, then text, then yes or no, then dates, the way MongoDB does it. */
const kind = (v) => (v instanceof Date ? 3 : { number: 0, bigint: 0, string: 1 }[typeof v] ?? 2);

/** Below zero when a comes first. Neither may be missing. */
function compare(a, b) {
  const [x, y] = [kind(a), kind(b)];
  if (x !== y) return x - y;
  if (x === 1) return words.compare(a, b);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The same rows in order of `value(row)`. Rows without a value come last both ways, and equal rows stay as they were. */
export function sorted(rows, value, down = false) {
  const all = rows.map((row) => [row, value(row)]);
  const filled = all.filter(([, v]) => !missing(v)).sort(([, a], [, b]) => (down ? compare(b, a) : compare(a, b)));
  return [...filled, ...all.filter(([, v]) => missing(v))].map(([row]) => row);
}

/** What pressing a column does next: low to high, high to low, and then back to how it was. */
export const nextSort = (now, key) => (now?.key !== key ? { key, down: false } : now.down ? null : { key, down: true });
