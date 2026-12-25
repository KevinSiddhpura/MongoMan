import { useRef } from 'react';

/** Puts keyboard focus back where it was when a dialog closes. With `calm` no button has the focus at first, for a dialog that may open by itself. */
export function useReturnFocus(calm = false) {
  const opener = useRef(null);
  return {
    onOpenAutoFocus: (e) => {
      opener.current = document.activeElement;
      if (calm) { e.preventDefault(); e.target.focus(); }
    },
    onCloseAutoFocus: (e) => {
      e.preventDefault();
      const el = opener.current;
      (el?.isConnected && el !== document.body ? el : document.getElementById('main'))?.focus({ preventScroll: true });
    },
  };
}
