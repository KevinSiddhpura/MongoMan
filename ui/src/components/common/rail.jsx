import { useEffect, useRef } from 'react';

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

/** The ruler beside the page in a window with room. It moves along when the page scrolls. */
export function Ruler() {
  const ruler = useRef(null);
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const room = document.documentElement.scrollHeight - innerHeight;
      ruler.current?.style.setProperty('--y', `${-scrollY}px`);
      ruler.current?.style.setProperty('--p', room > 0 ? Math.min(1, scrollY / room) : 0);
    };
    const soon = () => { frame ||= requestAnimationFrame(look); };
    const size = new ResizeObserver(soon);
    size.observe(document.getElementById('main'));
    look();
    addEventListener('scroll', soon, { passive: true });
    addEventListener('resize', soon);
    return () => { cancelAnimationFrame(frame); size.disconnect(); removeEventListener('scroll', soon); removeEventListener('resize', soon); };
  }, []);
  return <div ref={ruler} aria-hidden="true" className="ruler"><i /></div>;
}
