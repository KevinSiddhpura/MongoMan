import { useRef } from 'react';

/** Puts keyboard focus back where it was when a dialog closes. */
export function useReturnFocus() {
  const opener = useRef(null);
  return {
    onOpenAutoFocus: () => { opener.current = document.activeElement; },
    onCloseAutoFocus: (e) => {
      e.preventDefault();
      const el = opener.current;
      (el?.isConnected && el !== document.body ? el : document.getElementById('main'))?.focus({ preventScroll: true });
    },
  };
}
