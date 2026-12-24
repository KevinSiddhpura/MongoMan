// Kept outside the page, so your place and your searches are still there when you come back to Explore.
export const kept = { tab: 'documents', q: {}, steps: {}, places: {} };
/** What's open on one connection. Everything starts closed on a new one. */
export const place = (id) => (kept.places[id] ??= { ns: null, db: null, open: new Set() });
/** Makes Explore open on a collection. */
export function openAt(info, { db, name }) {
  const at = place(info.saved ?? info.id);
  Object.assign(at, { ns: `${db}.${name}`, db, open: new Set(at.open).add(db) });
  kept.tab = 'documents';
}
