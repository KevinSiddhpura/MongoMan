import { useRef, useState } from 'react';
import { cn } from 'cn';
import { change, DEFAULTS, useSettings } from '@/lib/settings';

const LEAST = 14;
const MOST = 40;
const REST = 38; // What the page next to the list needs.
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
const most = () => Math.max(LEAST, Math.min(MOST, document.documentElement.clientWidth / rem() - REST));
const fit = (width) => Math.round(Math.min(most(), Math.max(LEAST, width)) * 10) / 10;

/** A list on the left and a page on the right, with a line between them that can be dragged. The width is remembered.
 *  Where there's no room for that, `narrow` goes above the page instead. The page itself stays the same one. */
export function Split({ wide, list, narrow, label, children }) {
  const { sidebar } = useSettings();
  const [dragged, setDragged] = useState(null); // Only while dragging, so nothing is saved at every step.
  const box = useRef(null);
  const width = dragged ?? sidebar;
  const save = (next) => { setDragged(null); change({ sidebar: next }); };
  const drop = () => { if (dragged != null) save(dragged); };
  const onKeyDown = (e) => {
    const now = fit(width);
    const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: LEAST, End: MOST }[e.key];
    if (next == null) return;
    e.preventDefault();
    save(fit(next));
  };
  return (
    <div ref={box} className={cn('split bg-background', wide && 'grid')} style={wide ? { gridTemplateColumns: `clamp(${LEAST}rem, ${width}rem, max(${LEAST}rem, 100vw - ${REST}rem)) minmax(0, 1fr)` } : undefined}>
      {wide ? <div className="relative border-r">
        <div className="split-list sticky top-12 max-h-[calc(100vh-3rem)] overflow-y-auto p-4">{list}</div>
        <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label} aria-valuemin={LEAST} aria-valuemax={Math.round(most())} aria-valuenow={Math.round(fit(width))} title="Drag to resize. Double-click to reset."
          className={cn('absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-1 after:w-0.5 after:transition-colors hover:after:bg-to', dragged != null && 'after:bg-to')}
          onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragged(fit((e.clientX - box.current.getBoundingClientRect().left) / rem())); }}
          onLostPointerCapture={drop} onDoubleClick={() => save(DEFAULTS.sidebar)} onKeyDown={onKeyDown} />
      </div> : narrow}
      <div className={cn('split-page min-w-0', wide && 'min-h-[calc(100vh-7rem)]')}>{children}</div>
    </div>
  );
}
