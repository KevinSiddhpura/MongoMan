import { useEffect, useMemo, useState } from 'react';
import { api, say, showError, tell } from '@/lib/store';
import { num, plural } from '@/lib/format';
import { ErrorNote, Segments } from '@/components/common/bits';
import { Bone } from '@/components/common/pixels';
import { SwitchSetting } from '@/components/common/setting';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const HOUR = 3600_000;
const SPANS = { day: { ms: 24 * HOUR, bucket: HOUR, words: 'the last 24 hours' }, week: { ms: 168 * HOUR, bucket: 24 * HOUR, words: 'the last 7 days' } };
const share = (v) => `${Math.round(v)}%`;
const rate = (v) => `${num(v < 10 ? Math.round(v * 10) / 10 : Math.round(v))} a second`;
/** Which figure of a point it is, and how it's written. Without a `top`, the scale fits the highest one. */
const FIGURES = [{ at: 2, name: 'Memory in use', say: share, top: 100 }, { at: 3, name: 'Connections in use', say: share, top: 100 }, { at: 4, name: 'Load', say: rate }, { at: 5, name: 'Disk space in use', say: share, top: 100 }];
const moment = (at) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
/** A round number that's just above the highest one. */
const roomFor = (v) => { const unit = 10 ** Math.floor(Math.log10(Math.max(1, v))); return [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= v); };

function Line({ figure, points, from, until, every, picked, onPick }) {
  const known = points.filter((p) => p[figure.at] != null);
  const top = figure.top ?? roomFor(Math.max(1, ...known.map((p) => p[figure.at])));
  const x = (at) => ((at - from) / (until - from)) * 100;
  const y = (v) => 100 - (v / top) * 100;
  // A gap in time, or a server that didn't answer, is a gap in the line.
  const parts = [];
  let last = null;
  for (const p of points) {
    if (p[figure.at] == null) { last = null; continue; }
    if (!last || p[0] - last[0] > every * 2.5) parts.push([]);
    parts.at(-1).push(p);
    last = p;
  }
  const now = picked ?? known.at(-1);
  const value = now?.[figure.at];
  const move = (e) => { const box = e.currentTarget.getBoundingClientRect(); const at = from + ((e.clientX - box.left) / box.width) * (until - from); onPick(points.reduce((a, b) => (Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a))); };
  const high = known.length ? Math.max(...known.map((p) => p[figure.at])) : null;
  return (
    <figure className="grid content-start gap-2.5 bg-background px-6 py-4">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-semibold">{figure.name}</span><span className="text-sm text-muted-foreground tabular-nums">{!known.length ? 'Not known' : <>{picked ? `${moment(picked[0])}: ` : 'Newest: '}<span className="font-medium text-foreground">{value == null ? (now[1] === 'gone' ? 'no answer' : 'not known') : figure.say(value)}</span></>}</span></figcaption>
      {known.length > 0 && <>
        <div className="relative h-20 touch-none border-b border-input" role="img" aria-label={`${figure.name}: from ${figure.say(Math.min(...known.map((p) => p[figure.at])))} to ${figure.say(high)}. The table below has the figures.`} onPointerMove={move} onPointerLeave={() => onPick(null)}>
          <span aria-hidden="true" className="absolute inset-x-0 top-0 border-t border-dashed" /><span aria-hidden="true" className="absolute inset-x-0 top-1/2 border-t border-dashed" />
          <span aria-hidden="true" className="absolute -top-2.5 left-0 bg-background pr-2 text-xs text-muted-foreground tabular-nums">{figure.say(top)}</span>
          <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            {points.filter((p) => p[1] === 'gone').map((p) => <rect key={p[0]} x={x(p[0])} width={Math.max(0.3, (every / (until - from)) * 100)} y="0" height="100" fill="var(--destructive)" opacity="0.25" />)}
            {parts.map((part) => <polyline key={part[0][0]} points={(part.length > 1 ? part : [part[0], part[0]]).map((p, i) => `${x(p[0]) + (part.length > 1 ? 0 : i * 0.3)},${y(p[figure.at])}`).join(' ')} fill="none" stroke="var(--to)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
          </svg>
          {picked && <span aria-hidden="true" className="absolute inset-y-0 border-l border-foreground/50" style={{ left: `${x(picked[0])}%` }} />}
          {picked && value != null && <span aria-hidden="true" className="absolute size-2.5 -translate-1/2 rounded-full border-2 border-background bg-to" style={{ left: `${x(picked[0])}%`, top: `${y(value)}%` }} />}
        </div>
        <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>{moment(from)}</span><span>Now</span></div>
      </>}
    </figure>
  );
}

/** The highest figure of every hour or day, for whoever can't see the lines. */
function Highest({ points, span }) {
  const rows = [...Map.groupBy(points, (p) => { const d = new Date(p[0]); d.setMinutes(0, 0, 0); if (span.bucket > HOUR) d.setHours(0); return d.getTime(); })].reverse();
  const most = (list, f) => { const all = list.map((p) => p[f.at]).filter((v) => v != null); return all.length ? f.say(Math.max(...all)) : 'Not known'; };
  return (
    <details className="px-6 py-3"><summary className="cursor-pointer font-medium">Show the highest figures as a table</summary>
      <Table className="mt-4"><TableHeader><TableRow><TableHead>From</TableHead>{FIGURES.map((f) => <TableHead key={f.at} className="text-right">{f.name}</TableHead>)}<TableHead className="text-right">Didn't answer</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(([at, list]) => <TableRow key={at}><TableCell>{span.bucket > HOUR ? new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }) : moment(at)}</TableCell>{FIGURES.map((f) => <TableCell key={f.at} className="text-right tabular-nums">{most(list, f)}</TableCell>)}<TableCell className="text-right tabular-nums">{plural(list.filter((p) => p[1] === 'gone').length, 'time')}</TableCell></TableRow>)}</TableBody></Table>
    </details>
  );
}

const seen = new Map(); // What was last seen of each server, to show at once when you come back to it.
/** Whether servers are watched all the time, and what was seen of this one. */
export function PastDays({ server }) {
  const [state, setState] = useState(seen.get(server.id) ?? null);
  const [error, setError] = useState(null);
  const [name, setName] = useState('day');
  const [picked, setPicked] = useState(null);
  useEffect(() => {
    let live = true;
    const look = () => api('health/past', { id: server.id }).then((s) => { const now = { ...s, at: Date.now() }; seen.set(server.id, now); if (live) { setState(now); setError(null); } }, (e) => live && setError(e));
    setState(seen.get(server.id) ?? null); setPicked(null);
    look();
    const timer = setInterval(() => { if (!document.hidden) look(); }, 30_000);
    return () => { live = false; clearInterval(timer); };
  }, [server.id]);
  const span = SPANS[name];
  const points = useMemo(() => (state?.points ?? []).filter((p) => p[0] > state.at - span.ms), [state, span]);
  if (!state) return error ? <div className="px-6 py-6"><ErrorNote error={error} /></div> : (
    <div className="late"><p role="status" className="sr-only">Looking up the past days…</p>
      <div className="grid min-h-19 content-center gap-3 border-b px-6"><Bone className="w-72" /><Bone i={1} className="w-full max-w-xl" /></div>
      <div className="cells border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 24rem), 1fr))' }}>{FIGURES.map((f, i) => <div key={f.at} className="grid gap-4 bg-background px-6 py-5"><p className="font-semibold">{f.name}</p><Bone i={i} className="h-20 w-full" /></div>)}</div></div>
  );
  const turn = async (on) => {
    // Asked here, because a browser only allows it after somebody pressed something.
    if (on && window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});
    try { await api('health/watch', { on }); const now = { ...state, on }; seen.clear(); seen.set(server.id, now); setState(now); tell(on ? 'Your servers are watched from now on' : 'Your servers aren\'t watched any more'); } catch (e) { showError(e); }
  };
  const missed = points.filter((p) => p[1] === 'gone').length;
  return (
    <>
      <div className="border-b px-6"><SwitchSetting title="Watch my servers while MongoMan is open" text="Looks at every saved server every 5 minutes, and tells you when one needs attention or can't be reached. A server whose password isn't remembered is left out." checked={state.on} onChange={turn} /></div>
      {points.length > 0 ? <>
        <div className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-2"><p>{missed ? `It didn't answer ${plural(missed, 'time')} in ${span.words}. That's marked in red.` : `It always answered in ${span.words}, as far as MongoMan was open.`}</p><Segments label="How far back" value={name} onChange={(v) => { setName(v); setPicked(null); say(`Showing ${SPANS[v].words}`); }} options={[['day', '24 hours'], ['week', '7 days']]} /></div>
        <div className="cells border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 24rem), 1fr))' }}>{FIGURES.map((f) => <Line key={f.at} figure={f} points={points} from={state.at - span.ms} until={state.at} every={state.every} picked={picked} onPick={setPicked} />)}</div>
        <Highest points={points} span={span} />
      </> : <p className="px-6 py-6 text-muted-foreground">{state.on ? 'The first figures will be here in a minute.' : server.unsaved ? 'Save this connection to keep its figures.' : 'Turn this on to see how the last week went.'}</p>}
    </>
  );
}
