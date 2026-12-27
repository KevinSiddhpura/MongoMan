import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { showError, tell } from '@/lib/store';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

// Every menu is a list of { label, hint, Icon, run, danger }, with null for a line between them.

export const copyItem = (label, text, said = 'Copied') => ({ label, Icon: Copy, run: () => navigator.clipboard.writeText(text).then(() => tell(said), () => showError({ title: 'The browser didn\'t allow copying' })) });

/** Lines only stand between items, never first, last or twice. */
const tidy = (items) => items.filter(Boolean).length ? items.filter((x, i) => x || (items.slice(0, i).some(Boolean) && items[i + 1])) : [];
/** The items of a menu. What they do waits until the menu is closed, so it can't take the focus back from a dialog. */
export function MenuItems({ items }) {
  const pictures = items.some((x) => x?.Icon || x?.svg);
  return tidy(items).map((x, i) => (x ? (
    <DropdownMenuItem key={i} className={x.danger ? 'text-destructive data-highlighted:text-destructive' : undefined} onSelect={() => setTimeout(() => Promise.resolve().then(x.run).catch(showError))}>
      {x.Icon ? <x.Icon aria-hidden="true" /> : x.svg ? <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: x.svg }} /> : pictures && <span aria-hidden="true" className="w-4 shrink-0" />}
      <span className="min-w-0 break-words">{x.label}{x.hint && <span className="block text-sm text-muted-foreground">{x.hint}</span>}</span>
    </DropdownMenuItem>) : <DropdownMenuSeparator key={i} />));
}

/** For `onContextMenu`: what a right-click on this offers. `make` gets the event. With `more`, the buttons of the row come after it. */
export const offer = (make, more = false) => (e) => {
  if (!e.currentTarget.contains(e.target)) return; // It was in a dialog or a menu that this row opened.
  const now = e.nativeEvent;
  now.offered ??= [];
  if (!now.whole) now.offered.push(...make(e));
  now.whole ||= !more;
};

const SKIP = '[aria-haspopup], [aria-expanded], [role=switch], [role=checkbox], [role=radio], [role=tab], [data-no-menu]';
/** What the buttons in the row around `el` do. The menu presses the button itself, so it can never do something else, or something that isn't allowed now. */
function fromRow(el) {
  for (let row = el.closest('li, tr, article'); row; row = row.parentElement?.closest('li, tr, article')) {
    if (row.closest('nav, thead')) return [];
    const all = [...row.querySelectorAll('button')].filter((b) => !b.matches(SKIP) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && b.checkVisibility());
    // A button that is the whole row does the same with an ordinary click.
    if (all.length > 8 || (all.length === 1 && all[0].parentElement === row && row.childElementCount === 1)) return [];
    if (all.length) return all.map((b) => { const label = b.dataset.menu ?? (b.textContent.trim() || b.title || b.ariaLabel); return { label, svg: b.querySelector('svg')?.outerHTML, danger: /^(Delete|Remove)\b/.test(label), run: () => b.click() }; });
  }
  return [];
}

/** The one menu for every right-click in the app. Give its `open` to `onContextMenu` around everything. Where there's nothing to offer, and in text boxes, the browser's own menu comes up, and with Shift it always does. */
export function useRightClick() {
  const [at, setAt] = useState(null);
  const before = useRef(null); // What had the focus, until it's given back.
  const showing = useRef(null);
  showing.current = at;
  useEffect(() => {
    if (!at) return undefined;
    // Only when what it belongs to has moved. A browser may report a scroll late, when the menu is open already.
    const moved = () => { const now = at.el.getBoundingClientRect(); if (Math.abs(now.top - at.box.top) > 2 || Math.abs(now.left - at.box.left) > 2) setAt(null); };
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => { window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', moved); };
  }, [at]);
  const open = (e) => {
    const el = e.target;
    if (e.shiftKey || el.closest('input, textarea, select, [contenteditable=true], a[href], [role=menu]')) return;
    const now = e.nativeEvent;
    const items = [...(now.offered ?? []), ...(now.whole ? [] : [null, ...fromRow(el)])];
    if (!items.some(Boolean)) return;
    e.preventDefault();
    const marked = window.getSelection();
    const text = marked.toString();
    if (text.trim() && marked.containsNode(el, true)) items.unshift(copyItem('Copy selected text', text), null);
    const active = document.activeElement;
    if (active !== document.body && !active.closest('[role=menu]')) before.current = active;
    // The Menu key on a keyboard has no place of its own in every browser.
    const box = el.getBoundingClientRect();
    const [x, y] = e.clientX || e.clientY ? [e.clientX, e.clientY] : [box.left + 16, box.bottom];
    setAt({ x, y, el, box, items, key: now.timeStamp, over: Boolean(el.closest('[role=dialog], [role=alertdialog]')) });
  };
  const menu = at && (
    // Over a dialog it has to be modal too, or the dialog would close as soon as something in the menu is pressed.
    <DropdownMenu key={at.key} open modal={at.over} onOpenChange={(o) => { if (!o) setAt((now) => (now === at ? null : now)); }}>
      <DropdownMenuTrigger asChild><span aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} /></DropdownMenuTrigger>
      <DropdownMenuContent sideOffset={2} aria-label="What you can do with this" className="w-auto min-w-52" onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (showing.current) return; // The next menu is open already, and would close if it lost the focus.
        if (before.current?.isConnected) before.current.focus({ preventScroll: true });
        before.current = null;
      }}><MenuItems items={at.items} /></DropdownMenuContent>
    </DropdownMenu>
  );
  return { open, menu };
}
