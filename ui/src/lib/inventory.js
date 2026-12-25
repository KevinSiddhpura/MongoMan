import { useCallback, useEffect, useRef, useState } from 'react';
import { api, useApp } from '@/lib/store';

const known = new Map(); // The last list of each connection, so a page can show it at once.
function remember(key, items) {
  known.delete(key); known.set(key, items);
  if (known.size > 12) known.delete(known.keys().next().value);
}

/** The collections on one of the connected servers. What was there last time is shown right away, and a new list follows. Until then, `loading` is true. */
export function useInventory(side) {
  const info = useApp()[side];
  const key = info?.id ?? null; // New for every connection.
  const [state, setState] = useState({ key: null, items: null, error: null, loading: true });
  const turn = useRef(0); // Only the newest question may answer, also when the server was switched in the meantime.
  const load = useCallback(() => {
    const mine = ++turn.current;
    const show = (error, loading = false) => { if (mine === turn.current) setState({ key, items: known.get(key) ?? null, error, loading }); };
    show(null, true);
    if (key) api('inventory', { side }).then((items) => { if (mine === turn.current) remember(key, items); show(null); }, (e) => show(e));
  }, [key, side]);
  useEffect(() => { load(); return () => { turn.current++; }; }, [load]);
  const { items, error, loading } = state.key === key ? state : { items: known.get(key) ?? null, error: null, loading: true };
  return { items, error, loading, reload: load };
}
