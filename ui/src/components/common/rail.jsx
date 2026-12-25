import { useEffect, useRef, useState } from 'react';
import { isStill } from '@/lib/settings';
import { useParts } from '@/lib/parts';

const LINE = 1.75;
const NOW = 2.5;
/** Names beside a page. The ones you've had collect at the top, the current one is large, and the rest wait at the bottom. */
export function Index({ items, now, onPick, label }) {
  const at = (i) => (i <= now ? `${i * LINE}rem` : `calc(100cqh - ${(items.length - i) * LINE}rem)`);
  return (
    <nav aria-label={label} className="h-full"><ol className="index relative h-full" style={{ minHeight: `${items.length * LINE + NOW}rem` }}>
      {items.map(({ id, name, about, off }, i) => <li key={id} style={{ '--at': at(i) }}><button type="button" disabled={off} aria-label={about} title={name} aria-current={i === now ? 'step' : undefined} onClick={() => onPick(id)}>{name}</button></li>)}
    </ol></nav>
  );
}

/** What's beside the page in a window with room: a ruler, and the parts of the page if it has a few. */
export function Rail({ names }) {
  const parts = useParts();
  const ruler = useRef(null);
  const picked = useRef(null);
  const [now, setNow] = useState(0);
  const [long, setLong] = useState(false);
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const page = document.documentElement;
      const room = page.scrollHeight - innerHeight;
      const p = room > 0 ? Math.min(1, scrollY / room) : 0;
      ruler.current?.style.setProperty('--y', `${-scrollY}px`);
      ruler.current?.style.setProperty('--p', p);
      setLong(room > 40);
      // The last parts of a page may never reach the top, so the one you picked counts until you scroll by yourself.
      const chosen = parts.findIndex((x) => x.el === picked.current);
      const reached = p > 0.995 ? parts.length - 1 : parts.findLastIndex((x) => x.el.getBoundingClientRect().top < innerHeight * 0.3);
      setNow(chosen >= 0 ? chosen : Math.max(0, reached));
    };
    const soon = () => { frame ||= requestAnimationFrame(look); };
    const free = () => { picked.current = null; };
    const size = new ResizeObserver(soon);
    size.observe(document.getElementById('main'));
    look();
    addEventListener('scroll', soon, { passive: true });
    addEventListener('resize', soon);
    addEventListener('wheel', free, { passive: true });
    addEventListener('keydown', free);
    addEventListener('pointerdown', free);
    return () => { cancelAnimationFrame(frame); size.disconnect(); removeEventListener('scroll', soon); removeEventListener('resize', soon); removeEventListener('wheel', free); removeEventListener('keydown', free); removeEventListener('pointerdown', free); };
  }, [parts]);
  const pick = (i) => {
    const { el } = parts[i];
    picked.current = el;
    setNow(i);
    el.scrollIntoView({ behavior: isStill() ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  };
  return (
    <>
      <div ref={ruler} aria-hidden="true" className="ruler"><i /></div>
      {names && long && parts.length > 1 && <div className="fixed top-12 right-8 bottom-0 w-[15.5rem] py-6"><Index label="Parts of this page" now={now} onPick={pick} items={parts.map((p, i) => ({ id: i, name: p.name }))} /></div>}
    </>
  );
}
