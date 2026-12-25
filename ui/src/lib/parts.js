import { useEffect, useRef, useSyncExternalStore } from 'react';

/** The parts of the page that's open, from top to bottom, for the list beside it. */
let parts = [];
const listeners = new Set();
const update = (next) => { parts = next; listeners.forEach((f) => f()); };
const below = (a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

export const useParts = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => parts);
/** Puts one part in the list for as long as it's on the page. */
export function usePart(name) {
  const ref = useRef(null);
  useEffect(() => {
    const part = { name, el: ref.current };
    update([...parts, part].sort(below));
    return () => update(parts.filter((p) => p !== part));
  }, [name]);
  return ref;
}
