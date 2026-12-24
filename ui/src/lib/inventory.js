import { useCallback, useEffect, useRef, useState } from 'react';
import { api, useApp } from '@/lib/store';

/** The collections on one of the connected servers. */
export function useInventory(side) {
  const info = useApp()[side];
  const key = info?.id ?? null; // New for every connection.
  const [state, setState] = useState({ items: null, error: null });
  const turn = useRef(0); // Only the newest question may answer, also when the server was switched in the meantime.
  const load = useCallback(() => {
    const mine = ++turn.current;
    const show = (next) => { if (mine === turn.current) setState(next); };
    show({ items: null, error: null });
    if (key) api('inventory', { side }).then((items) => show({ items, error: null }), (error) => show({ items: null, error }));
  }, [key, side]);
  useEffect(() => { load(); return () => { turn.current++; }; }, [load]);
  return { ...state, reload: load };
}
