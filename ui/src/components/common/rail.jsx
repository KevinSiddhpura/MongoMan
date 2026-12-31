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
