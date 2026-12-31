/** React also passes on what happens in a dialog that was opened from here. */
export const isInside = (e) => e.currentTarget.contains(e.target);
/** Whether Ctrl, or Cmd on a Mac, is held with one of these keys and nothing else. */
export const isShortcut = (e, ...keys) => isInside(e) && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && keys.includes(e.key.toLowerCase());
/** Presses a button, so it does the same as a click and stays quiet while it's busy or turned off. */
export const press = (button, e, ...keys) => { if (!isShortcut(e, ...keys)) return; e.preventDefault(); button.current?.click(); };
