import { useEffect, useState } from 'react';
import { cn } from 'cn';

const P = 18;
const grid = (cols, rows, x, y) => Array.from({ length: cols * rows }, (_, i) => [x + (i % cols) * P, y + Math.floor(i / cols) * P]);
const WIDTHS = [14, 32, 14, 50, 14, 50, 14, 32, 14, 32, 14, 50, 14, 14, 14, 50, 14, 50, 14, 32];
/** Two people, each a head and shoulders. */
const folk = (x) => [0, 3].flatMap((c) => [[c + 0.5, 0], [c, 2], [c + 1, 2], [c, 3], [c + 1, 3]]).map(([c, r]) => [x + c * P, 29 + r * P - (r ? P / 2 : 0)]);
/** Letters drawn in squares, one string for each row. */
const letters = (x, rows) => rows.flatMap((row, r) => [...row].flatMap((c, i) => (c === '#' ? [[x + i * P, 20 + r * P]] : [])));
const SCENES = {
  connect: { from: grid(4, 5, 8, 20), to: grid(4, 5, 242, 20), path: grid(8, 1, 89, 56), a: 'var(--foreground)', b: 'var(--to)' },
  explore: { from: grid(17, 6, 8, 12), to: [5, 9, 24, 28, 42, 44, 60, 65, 77, 81, 95].map((n) => [8 + (n % 17) * P, 12 + Math.floor(n / 17) * P]), a: 'var(--foreground)', b: 'var(--from)' },
  health: { from: grid(17, 6, 8, 12), to: [51, 52, 53, 54, 38, 22, 6, 24, 42, 60, 78, 96, 80, 64, 65, 66, 67].map((n) => [8 + (n % 17) * P, 12 + Math.floor(n / 17) * P]), a: 'var(--foreground)', b: 'var(--from)' },
  move: { from: grid(6, 5, 8, 20), to: grid(6, 5, 206, 20), a: 'var(--from)', b: 'var(--to)' },
  compare: { from: [...grid(6, 5, 8, 20), ...grid(6, 5, 206, 20)], to: [...grid(6, 5, 8, 20), ...grid(6, 5, 206, 20)], a: 'var(--foreground)', b: 'var(--to)' },
  people: { from: folk(8), to: folk(206), a: 'var(--from)', b: 'var(--to)' },
  help: { from: grid(4, 5, 8, 20), to: letters(242, ['###.', '...#', '.##.', '....', '.#..']), a: 'var(--foreground)', b: 'var(--to)' },
  settings: { from: grid(4, 5, 8, 20), to: letters(170, ['.##.....', '#..#.....', '####..##', '#..#.#.#', '#..#..##']), a: 'var(--foreground)', b: 'var(--to)' },
  backup: { from: grid(16, 2, 17, 0), to: grid(8, 4, 90, 56), a: 'var(--foreground)', b: 'var(--good)', file: true },
  restore: { from: grid(8, 4, 90, 56), to: grid(16, 2, 17, 0), a: 'var(--good)', b: 'var(--violet)', file: true },
  export: { from: grid(4, 5, 8, 20), to: WIDTHS.map((w, i) => [150 + [0, 24, 84, 108][i % 4], 20 + Math.floor(i / 4) * P, w]), a: 'var(--foreground)', b: 'var(--rose)' },
  import: { from: WIDTHS.map((_, i) => [8 + [0, 24, 84, 108][i % 4], 20 + Math.floor(i / 4) * P]), to: grid(4, 5, 242, 20), a: 'var(--foreground)', b: 'var(--teal)' },
};
const Outlines = ({ cells }) => cells.map(([x, y], i) => <rect key={i} x={x + 0.5} y={y + 0.5} width="13" height="13" fill="none" stroke="var(--border)" />);
const Drawing = ({ className, ...props }) => <svg viewBox="-4 -4 328 140" aria-hidden="true" className={cn('h-auto w-full max-w-md', className)} {...props} />;

/** Each little square is a document on its way. It plays once, and again when you point at it. */
function usePixels() { const [run, setRun] = useState(0); return [run, () => setRun((n) => n + 1)]; }
function Pixels({ kind, run }) {
  const s = SCENES[kind];
  return (
    <svg viewBox="-4 -4 328 140" aria-hidden="true" className="h-auto w-full max-w-md">
      {s.file && <path d="M82 46h134l18 18v68H82Z" fill="none" stroke="var(--input)" />}
      <Outlines cells={[...s.from, ...(s.path ?? [])]} />
      <g key={run}>{s.to.map(([x, y, w = 14], i) => { const [fx, fy] = s.from[i % s.from.length]; return <rect key={i} className="fly" x={x} y={y} width={w} height="14" style={{ '--i': i, '--dx': `${fx - x}px`, '--dy': `${fy - y}px`, '--a': s.a, '--b': s.b }} />; })}</g>
    </svg>
  );
}

/** The picture next to a page's title. It plays when the page opens, and again when you point at it. */
export function Art({ kind }) {
  const [run, replay] = usePixels();
  return <div onPointerEnter={replay}><Pixels kind={kind} run={run} /></div>;
}

/**
 * The same picture, tied to work that's really running: as many squares have arrived as there are
 * documents copied. With an unknown total (percent is null) they keep streaming across instead.
 */
export function Working({ kind, percent, running, streaming }) {
  const s = SCENES[kind] ?? SCENES.backup; // Checking and unlocking are about the same file.
  // Starts empty, so work that's already finished still plays once.
  const [shown, setShown] = useState(0);
  useEffect(() => { const t = setTimeout(() => setShown(percent ?? 0), 60); return () => clearTimeout(t); }, [percent]);
  const total = s.to.length;
  const arrived = Math.floor((shown / 100) * total);
  const flow = running && (streaming || percent == null || percent < 100);
  const start = (i) => { const [x, y] = s.to[i]; const [fx, fy] = s.from[i % s.from.length]; return { '--dx': `${fx - x}px`, '--dy': `${fy - y}px`, '--a': s.a, '--b': s.b }; };
  const cell = (i, props, key = i) => { const [x, y, w = 14] = s.to[i]; return <rect key={key} x={x} y={y} width={w} height="14" {...props} />; };
  // The next few in line are always on their way, so a slow copy doesn't look stuck.
  const next = Array.from({ length: Math.min(6, total) }, (_, n) => (arrived + n) % total);
  return (
    <Drawing>
      {s.file && <path d="M82 46h134l18 18v68H82Z" fill="none" stroke="var(--input)" />}
      <Outlines cells={s.from} />
      {s.to.map((_, i) => cell(i, { className: cn('arrive', i >= arrived && 'away', running && !flow && 'glow'), style: { ...start(i), '--i': i, transitionDelay: `${(i % 12) * 28}ms` } }))}
      {flow && next.map((i, n) => cell(i, { className: 'carry', style: { ...start(i), '--i': n } }, `next${n}`))}
    </Drawing>
  );
}

const LEFT = grid(6, 5, 8, 20);
const RIGHT = grid(6, 5, 206, 20);
/** Two sides being compared. Pairs turn green as they're checked, and red if they turned out different. */
export function Comparing({ percent, running, wrong = 0 }) {
  const [shown, setShown] = useState(0);
  useEffect(() => { const t = setTimeout(() => setShown(percent ?? 0), 60); return () => clearTimeout(t); }, [percent]);
  const checked = Math.floor((shown / 100) * LEFT.length);
  const bad = wrong ? Math.max(1, Math.round(wrong * LEFT.length)) : 0;
  const side = (cells, color) => cells.map(([x, y], i) => <rect key={i} x={x} y={y} width="14" height="14" className={cn('pair', running && 'glow')} style={{ '--i': i, fill: i < checked ? (i >= LEFT.length - bad ? 'var(--destructive)' : 'var(--good)') : color, transitionDelay: `${(i % 30) * 22}ms` }} />);
  return <Drawing>{side(LEFT, 'var(--from)')}{side(RIGHT, 'var(--to)')}{[0, 1, 2, 3].map((i) => <rect key={i} x={132 + i * P} y="56" width="13" height="13" fill="none" stroke="var(--border)" />)}{running && [0, 1, 2, 3].map((i) => <rect key={`l${i}`} x={131.5 + i * P} y="55.5" width="14" height="14" className="blink" style={{ '--i': i, fill: 'var(--foreground)' }} />)}</Drawing>;
}

const HERE = grid(4, 5, 8, 20);
const THERE = grid(4, 5, 242, 20);
const FIELD = grid(17, 6, 8, 12);
/** Something being waited for. It only appears when the wait is long enough to notice. */
export function Waiting({ kind = 'look', children, className }) {
  return (
    <div className={cn('late grid justify-items-center gap-5 py-6', className)}>
      <Drawing className="max-w-sm">
        {kind === 'connect' ? <>
          {HERE.map(([x, y], i) => <rect key={i} x={x} y={y} width="14" height="14" fill="var(--foreground)" />)}
          {THERE.map(([x, y], i) => <rect key={i} x={x} y={y} width="14" height="14" className="wave" style={{ '--i': i % 4 + 6, fill: 'var(--to)' }} />)}
          {SCENES.connect.path.map(([x, y], i) => <g key={i}><rect x={x + 0.5} y={y + 0.5} width="13" height="13" fill="none" stroke="var(--border)" /><rect x={x} y={y} width="14" height="14" className="blink" style={{ '--i': i, fill: 'var(--to)' }} /></g>)}
        </> : FIELD.map(([x, y], i) => <rect key={i} x={x} y={y} width="14" height="14" className="wave" style={{ '--i': (i % 17) + Math.floor(i / 17), fill: `var(--${kind === 'check' ? 'good' : 'from'})` }} />)}
      </Drawing>
      {children && <p role="status" className="text-center text-muted-foreground">{children}</p>}
    </div>
  );
}

/** Stands where a line of text or a figure is about to come, so nothing moves when it's there. `i` lets a few of them take turns. */
export const Bone = ({ className, i = 0 }) => <span aria-hidden="true" className={cn('wave block h-3 bg-muted-foreground/40', className)} style={{ '--i': i }} />;

/** Three squares taking turns, for a button that's busy. */
export const Dots = () => <span aria-hidden="true" className="flex gap-1">{[0, 1, 2].map((i) => <i key={i} className="blink size-1.5 bg-current" style={{ '--i': i * 2 }} />)}</span>;
/** Squares running along the bottom edge of a card while it connects. */
export const Stream = () => <span aria-hidden="true" className="absolute inset-x-0 bottom-0 flex h-1 justify-between overflow-hidden px-1">{Array.from({ length: 24 }, (_, i) => <i key={i} className="blink size-1 bg-to" style={{ '--i': i / 3 }} />)}</span>;
