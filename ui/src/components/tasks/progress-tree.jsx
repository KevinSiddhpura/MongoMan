import { useId, useState } from 'react';
import { Check, ChevronRight, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { num, plural, sum } from '@/lib/format';
import { Dots } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';

/** A progress bar with its percentage inside. The number changes color where the bar passes under it. */
export function Meter({ value, label, className, tone = 'bg-to' }) {
  const text = `${value}%`;
  const layer = 'absolute inset-0 grid place-items-center text-sm font-semibold tabular-nums';
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className={cn('relative h-6 overflow-hidden rounded-sm border border-input bg-background', className)}>
      <span aria-hidden="true" className={layer}>{text}</span>
      <span aria-hidden="true" className={cn(layer, tone, 'text-on-badge transition-[clip-path] duration-500')} style={{ clipPath: `inset(0 ${100 - value}% 0 0)` }}>{text}</span>
    </div>
  );
}

/** Never 100 while something is still going on. */
export const share = (done, total, finished) => (finished ? 100 : total > 0 ? Math.min(99, Math.floor((done / total) * 100)) : 0);

function State({ row }) {
  return <span className="flex items-center gap-2">{row.busy ? <Dots /> : row.bad ? <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" /> : row.finished && <Check className="size-4 shrink-0 text-good" aria-hidden="true" />}<span className="min-w-0 break-words">{row.status}</span></span>;
}
const LINE = 'grid items-center gap-x-6 gap-y-2 px-3 py-3 grid-cols-[minmax(0,1.2fr)_minmax(8rem,1fr)_minmax(0,1.2fr)]';

/**
 * Collections grouped by database. Each database opens to show what has been done in it.
 * Rows are { db, name, done, total, unit, status, detail, busy, bad, finished }.
 */
export function ProgressTree({ rows, label }) {
  const dbs = [...new Set(rows.map((r) => r.db))];
  const [open, setOpen] = useState(() => new Set(dbs.length === 1 ? dbs : []));
  const id = useId();
  const toggle = (db) => setOpen((old) => { const next = new Set(old); if (!next.delete(db)) next.add(db); return next; });
  const all = dbs.every((db) => open.has(db));
  return (
    <section aria-label={label} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">{plural(dbs.length, 'database')}, {plural(rows.length, 'collection')}</h3>
        {dbs.length > 1 && <Button variant="link" onClick={() => setOpen(new Set(all ? [] : dbs))}>{all ? 'Close all' : 'Open all'}</Button>}</div>
      <ul className="border-t">{dbs.map((db, i) => {
        const inside = rows.filter((r) => r.db === db);
        const finished = inside.filter((r) => r.finished).length;
        const over = finished === inside.length;
        const busy = inside.filter((r) => r.busy);
        const bad = inside.filter((r) => r.bad).length;
        const row = { finished: over, bad: over && bad > 0, busy: busy.length > 0, status: bad && over ? plural(bad, 'collection with differences', 'collections with differences') : over ? 'Done' : busy.length ? `${busy[0].name}: ${busy[0].status.toLowerCase()}${busy.length > 1 ? `, and ${busy.length - 1} more` : ''}` : inside.find((r) => !r.finished).status };
        const shown = open.has(db);
        return (
          <li key={db} className="border-b">
            <h4><button type="button" aria-expanded={shown} aria-controls={`${id}-${i}`} onClick={() => toggle(db)} className={cn(LINE, 'w-full text-left transition-colors hover:bg-raised')}>
              <span className="flex min-w-0 items-center gap-3"><ChevronRight className={cn('size-4 shrink-0 transition-transform', shown && 'rotate-90')} aria-hidden="true" /><span className="min-w-0"><span className="block font-semibold break-all">{db}</span><span className="block text-sm text-muted-foreground">{finished} of {plural(inside.length, 'collection')} done, {plural(sum(inside, (r) => Math.floor(r.done)), 'document')}</span></span></span>
              {/* A collection counts for a little itself, so empty ones move the bar too. */}
              <Meter value={share(sum(inside, (r) => r.done + (r.finished ? 1 : 0)), sum(inside, (r) => Math.max(r.total, r.done) + 1), over)} label={`${db} progress`} />
              <State row={row} />
            </button></h4>
            <ul id={`${id}-${i}`} hidden={!shown} className="border-t bg-background">{shown && inside.map((r) => (
              <li key={r.name} className={cn(LINE, 'not-last:border-b pl-10')}>
                <span className="min-w-0"><span className="block break-all">{r.name}</span><span className="block text-sm text-muted-foreground tabular-nums">{r.view ? 'View' : `${num(Math.floor(r.done))} of ${num(Math.max(r.total, Math.floor(r.done)))} documents${r.unit}`}</span></span>
                <Meter className="h-5" value={share(r.done, r.total, r.finished || r.full)} label={`${r.name} progress`} />
                <div className="min-w-0"><State row={r} />{r.detail && <span className="block text-sm text-muted-foreground">{r.detail}</span>}</div>
              </li>))}</ul>
          </li>);
      })}</ul>
    </section>
  );
}

/** What's being worked on at this moment. */
export function Now({ rows }) {
  const busy = rows.filter((r) => r.busy);
  return <div className="grid gap-2 rounded-lg border bg-background p-4"><h3 className="text-sm text-muted-foreground">Right now</h3>
    {busy.length ? <ul className="grid gap-1">{busy.map((r) => <li key={`${r.db}.${r.name}`} className="flex flex-wrap items-center gap-x-3"><Dots /><span className="break-all"><span className="font-semibold">{r.db}.{r.name}</span></span><span className="text-muted-foreground">{r.status}{r.total > 0 && !r.full ? `, ${share(r.done, r.total)}%` : ''}</span></li>)}</ul> : <p>Getting ready…</p>}</div>;
}

const indexes = (n) => plural(n, 'index', 'indexes');
/** Rows for a copy. */
export function copyRows(job, active) {
  const data = job.items.filter((i) => i.type !== 'view');
  // Indexes are built one collection at a time, in order.
  const building = job.status === 'indexing' ? data.find((i) => i.phase === 'copied') : null;
  return job.items.map((i) => {
    const view = i.type === 'view';
    const finished = ['done', 'indexed'].includes(i.phase);
    const status = finished ? 'Done' : i === building ? 'Building indexes' : i.phase === 'copied' ? 'Waiting for indexes' : i.phase === 'copying' ? (active ? 'Copying' : 'Stopped partway') : 'Waiting';
    const made = view || !i.indexCount ? null : finished ? `${indexes(i.indexCount)} built` : `${indexes(i.indexCount)} to build`;
    return {
      db: i.toDb, name: i.name, view, done: i.copied, total: i.total ?? 0, unit: ' copied', finished, full: i.phase === 'copied', status,
      busy: active && (i === building || i.phase === 'copying'),
      detail: [made, i.inexact ? `${plural(i.inexact, 'document')} used outdated data types and were converted` : null].filter(Boolean).join('. '),
    };
  });
}
const STEP = { waiting: 'Waiting', settings: 'Checking settings', counting: 'Counting documents', documents: 'Comparing documents', indexes: 'Checking indexes' };
/** Rows for a comparison. */
export const verifyRows = (v) => (v.items ?? []).map((i) => {
  const finished = i.phase === 'done';
  return {
    db: i.db, name: i.name, view: i.type === 'view', done: finished ? i.total : i.checked, total: i.total, unit: v.mode === 'quick' ? ' sampled' : ' compared', finished, full: i.phase === 'indexes',
    busy: !finished && i.phase !== 'waiting', bad: finished && i.problems > 0,
    status: !finished ? STEP[i.phase] : i.problems ? 'Different' : 'Match', detail: i.phase === 'indexes' ? 'Documents are done' : null,
  };
});
/** How far a comparison is, from 0 to 99. */
export const verifyPercent = (v) => { const rows = verifyRows(v); return share(sum(rows, (r) => r.done + (r.finished ? 1 : 0)), sum(rows, (r) => Math.max(r.total, r.done) + 1)); };
