import { Children, useEffect, useId, useState } from 'react';
import { ArrowUpRight, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { useSettings } from '@/lib/settings';
import { usePart } from '@/lib/parts';
import { Art, Dots } from '@/components/common/pixels';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

/** True when at least this many rem fit across, so larger text switches to the simpler layout too. */
export function useWide(rem) {
  const { text } = useSettings();
  const fits = () => window.innerWidth / (0.16 * text) >= rem;
  const [wide, setWide] = useState(fits);
  useEffect(() => {
    const update = () => setWide(fits());
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [text, rem]);
  return wide;
}

/** One part of a page. Its bar stays in view while you read it. `short` is its name in the list beside the page. */
export function Section({ n, title, short, meta, children, className, bare }) {
  const ref = usePart(short ?? title);
  return (
    <section ref={ref} tabIndex={-1} aria-label={title} className="outline-none">
      <div className="part-bar flex min-h-11 items-center justify-between gap-4 py-2 px-10">
        <h2 className="caps">{n && <span className="text-muted-foreground">{n} / </span>}{title}</h2>
        {meta && <p className="caps text-right text-muted-foreground">{meta}</p>}
        <span aria-hidden="true" className="draw absolute inset-x-0 bottom-0 h-px bg-border" />
      </div>
      {bare ? children : <div className={cn('grid gap-6 py-8 px-10', className)}>{children}</div>}
    </section>
  );
}

/** `art` is the picture next to the title: the name of a scene, or something that shows running work. `action` is the page's main button. */
export function Intro({ title, children, art, action }) {
  const wide = useWide(62);
  const words = (
    <div className="grid content-start gap-4 self-start">
      <h1 className="display text-[clamp(2.1rem,4.6vw,4rem)]">{title}</h1>
      {children && <p className="max-w-[60ch] text-lg text-muted-foreground">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
  return (
    <header className={cn('enter border-b pt-12 pb-11 px-10', art && wide ? 'grid grid-cols-[minmax(0,1fr)_20rem] items-center gap-10' : 'grid gap-6 pt-14')}>
      {words}{art && (typeof art !== 'string' ? art : wide && <Art kind={art} />)}
    </header>
  );
}

const ICONS = { block: CircleAlert, bad: CircleAlert, warn: TriangleAlert, info: Info, good: CircleCheck };
const TONE = { block: 'border-destructive [&>svg]:text-destructive', bad: 'border-destructive [&>svg]:text-destructive', warn: 'border-warn [&>svg]:text-warn', info: '', good: 'border-good [&>svg]:text-good' };
export function Note({ kind = 'info', title, detail, fix, children }) {
  const Icon = ICONS[kind];
  return (
    <Alert role={kind === 'bad' ? 'alert' : undefined} className={cn('enter', TONE[kind])}>
      <Icon aria-hidden="true" />
      <AlertTitle className="wrap-anywhere">{title}</AlertTitle>
      {(detail || fix || children) && (
        <AlertDescription>
          {detail && <p className="wrap-anywhere">{detail}</p>}
          {fix && <p className="wrap-anywhere text-foreground"><strong>What to do: </strong>{fix}</p>}
          {children}
        </AlertDescription>
      )}
    </Alert>
  );
}
export const ErrorNote = ({ error, children }) => error && <Note kind="bad" title={error.title ?? 'Something went wrong'} detail={error.detail ?? error.message} fix={error.fix}>{children}</Note>;

export const Tag = ({ side, children }) => <Badge className={cn('text-on-badge', side === 'source' ? 'bg-from' : 'bg-to')}>{children}</Badge>;
export const Chip = ({ children, className }) => <Badge variant="outline" className={cn('bg-sunken text-muted-foreground', className)}>{children}</Badge>;

/** Runs an action and shows that it is busy. Errors go to onError. */
export function Act({ onAct, onError, busy = 'One moment…', children, disabled, ...props }) {
  const [running, setRunning] = useState(false);
  return (
    <Button disabled={disabled} aria-disabled={running || undefined} aria-busy={running} onClick={async () => {
      if (running) return; // Not disabled while busy, because that would lose keyboard focus.
      setRunning(true);
      try { await onAct(); } catch (e) { onError?.(e); } finally { setRunning(false); }
    }} {...props}>{running ? <><Dots />{busy}</> : children}</Button>
  );
}

export function Field({ label, hint, className, ...props }) {
  const id = useId();
  return (
    <div className={cn('grid content-start gap-2', className)}>
      <Label htmlFor={id} className="text-base">{label}</Label>
      <Input id={id} autoComplete="off" spellCheck={false} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Things below each other in one frame, each with something to do on the right. */
export const RowList = ({ children }) => <ul className="border">{children}</ul>;
export const RowItem = ({ title, text, children }) => <li className="flex flex-wrap items-center justify-between gap-4 border-b bg-background p-4 last:border-b-0"><span className="max-w-3xl min-w-0"><span className="block font-semibold break-all">{title}</span><span className="block text-sm break-words text-muted-foreground">{text}</span></span>{children}</li>;

/** A few short answers next to each other, of which one is on. */
export function Segments({ label, value, onChange, options }) {
  return (
    <ToggleGroup type="single" value={value} onValueChange={(v) => v && onChange(v)} aria-label={label}>
      {options.map(([v, text]) => <ToggleGroupItem key={v} value={v}>{text}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

/** A question with a few answers, each explained in a line. */
export function Choices({ label, value, onChange, options, className }) {
  const id = useId();
  return (
    <div className={cn('grid gap-3', className)}>
      <h3 id={id} className="font-semibold">{label}</h3>
      <RadioGroup value={value} onValueChange={onChange} aria-labelledby={id} className="cells border">
        {options.map((o, i) => (
          <label key={o.value} htmlFor={`${id}-${i}`} className={cn('flex items-start gap-4 bg-background p-4 transition-colors hover:bg-muted', value === o.value && 'bg-raised [--mark:inset_0_3px_0_var(--foreground)]', o.disabled && 'cursor-not-allowed text-muted-foreground')}>
            <RadioGroupItem value={o.value} id={`${id}-${i}`} disabled={o.disabled} className="mt-1" aria-describedby={o.text ? `${id}-${i}-text` : undefined} />
            <span className="min-w-0"><span className="block font-medium break-words">{o.title}</span>{o.text && <span id={`${id}-${i}-text`} className="block text-sm text-muted-foreground">{o.text}</span>}</span>
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}

/** A name in a table that opens what it's about. */
export const NameButton = (props) => <button type="button" className="min-h-8 text-left font-medium break-all underline decoration-border underline-offset-4 hover:decoration-foreground" {...props} />;
/** A small bar under a number, for how much of the whole it is. */
export const ShareBar = ({ share, className }) => <span aria-hidden="true" className={cn('mt-1 block h-1 w-20 bg-muted', className)}><span className="block h-full bg-from" style={{ width: `${Math.max(share * 100, share ? 2 : 0)}%` }} /></span>;

export function Figures({ items }) {
  return (
    <dl className="cells border" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 11rem), 1fr))' }}>
      {items.filter(Boolean).map(([label, value]) => (
        <div key={label} className="grid gap-2 bg-background p-5"><dt className="caps text-muted-foreground">{label}</dt><dd className="display text-3xl tabular-nums">{value}</dd></div>
      ))}
    </dl>
  );
}

export const Bar = ({ children }) => <div className="flex flex-wrap items-center gap-3 border-t py-6 px-10">{Children.toArray(children)}</div>;
export const Row = ({ children, className }) => <div className={cn('flex flex-wrap items-center gap-3', className)}>{children}</div>;
export const Todo = ({ items }) => <ol className="grid gap-3">{items.map((t, i) => <li key={i} className="flex gap-4"><span aria-hidden="true" className="caps grid size-7 shrink-0 place-items-center rounded-sm border border-input">{i + 1}</span><span>{t}</span></li>)}</ol>;

export function ReportLinks({ id }) {
  return (
    <div role="group" aria-label="Download the report" className="flex flex-wrap">
      {[['html', 'Report'], ['csv', 'CSV'], ['json', 'JSON']].map(([f, name], i) => (
        <Button key={f} asChild variant="outline" className="not-first:-ml-px not-first:rounded-l-none not-last:rounded-r-none"><a href={`/api/report?id=${encodeURIComponent(id)}&format=${f}`} download aria-label={`Download the report${i ? ` as ${name}` : ''}`}>{name}{!i && <ArrowUpRight aria-hidden="true" />}</a></Button>
      ))}
    </div>
  );
}

/** Something that can be opened. */
export const Fold = ({ title, children, open }) => <Accordion type="single" collapsible defaultValue={open ? 'x' : undefined} className="border-y"><AccordionItem value="x"><AccordionTrigger>{title}</AccordionTrigger><AccordionContent className="grid gap-5 px-1 pt-1">{children}</AccordionContent></AccordionItem></Accordion>;
