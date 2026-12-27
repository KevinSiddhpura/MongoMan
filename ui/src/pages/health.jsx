import { useEffect, useRef, useState } from 'react';
import { Activity, CalendarDays, CircleAlert, CircleCheck, CircleHelp, Compass, KeyRound, Pause, Play, Timer, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { api, get, go, loadSaved, say, set, showError, useApp } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { openAt } from '@/lib/places';
import { Act, ErrorNote, Intro, NameButton, Note, Panes, Row, Screen, Section, Segments, useWide } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { PastDays } from '@/components/common/past';
import { Bone, Dots, Waiting } from '@/components/common/pixels';
import { copyItem, offer } from '@/components/common/right-click';
import { copyItems } from '@/components/connections/copy';
import { Meter } from '@/components/tasks/progress-tree';
import { connectSide, freeSide, OpenDialog } from '@/components/connections/saved';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

const EVERY = 5000;
const KEEP = 40;
const STILL_GOOD = 5 * 60_000; // Figures this old are shown again while new ones are on their way.
const PATIENCE = 2500; // How long the first choice waits for servers that haven't answered.
const LEVEL = {
  good: { name: 'Fine', Icon: CircleCheck, text: 'text-good', bar: 'bg-good' },
  warn: { name: 'Keep an eye on it', Icon: TriangleAlert, text: 'text-warn', bar: 'bg-warn' },
  bad: { name: 'Needs attention', Icon: CircleAlert, text: 'text-destructive', bar: 'bg-destructive' },
  none: { name: 'Not known', Icon: CircleHelp, text: 'text-muted-foreground', bar: 'bg-to' },
};
const NAMES = { memory: 'Memory', connections: 'Connections', load: 'Load', disk: 'Disk space', slow: 'Slow operations' };
const lasting = (s) => (s < 60 ? plural(s, 'second') : s < 3600 ? plural(Math.floor(s / 60), 'minute') : s < 172_800 ? plural(Math.floor(s / 3600), 'hour') : plural(Math.floor(s / 86_400), 'day'));
const ms = (v) => (v == null ? 'None right now' : v < 1 ? 'Under 1 ms' : `${num(Math.round(v))} ms`);
const whole = (v) => (v < 10 ? v : Math.round(v));

/** What was seen last, so the page is there at once when you come back to it. */
const last = { list: null, past: {}, picked: null };
/** Every saved server is shown right away. Its figures come later. */
const expected = () => { const { saved } = get(); return saved.length ? saved.map((c) => ({ ...c, state: 'connecting', busy: true, view: null, error: null })).sort((a, b) => a.name.localeCompare(b.name)) : null; };
/** The servers from last time, without the ones that were removed since. */
const before = () => { const { saved } = get(); const list = last.list?.filter((c) => c.unsaved || saved.some((s) => s.id === c.id)); return list?.length ? list.map((c) => (c.view ? held({ ...c, state: 'connecting', view: null }, c) : c)) : expected(); };
/** A server that has to be connected again keeps its last figures until then. */
const held = (c, old) => (c.state === 'connecting' && old?.view && Date.now() - old.view.at < STILL_GOOD ? { ...c, state: 'ok', view: old.view, old: true } : c);

/** Asks about every server now and then again every few seconds, but not while nobody is looking. */
function useServers(paused) {
  const [state, setState] = useState(() => ({ list: before(), past: last.past, error: null }));
  const again = useRef(() => {});
  useEffect(() => { if (state.list) Object.assign(last, { list: state.list, past: state.past }); }, [state]);
  useEffect(() => {
    if (paused) return undefined;
    let timer, over = false, began = 0, quick = 12; // The first figures are looked for more often, so each one shows as soon as it's in.
    const next = async () => {
      clearTimeout(timer);
      let soon = false;
      if (Date.now() - began >= EVERY) began = Date.now();
      if (!document.hidden) {
        try {
          const list = await api('health', {});
          if (over) return;
          soon = list.some((c) => c.busy); // New figures are on their way, so look again as soon as they're in.
          setState((s) => {
            const old = new Map((s.list ?? []).map((c) => [c.id, c]));
            const past = {};
            for (const c of list) {
              const old = s.past[c.id] ?? { at: 0, rates: [] };
              past[c.id] = c.view && c.view.at !== old.at ? { at: c.view.at, rates: c.view.load.rate == null ? old.rates : [...old.rates, c.view.load.rate].slice(-KEEP) } : old;
            }
            return { list: list.map((c) => held(c, old.get(c.id))), past, error: null };
          });
        } catch (error) { if (over) return; setState((s) => ({ ...s, error })); }
      }
      clearTimeout(timer);
      timer = setTimeout(next, soon ? (quick-- > 0 ? 250 : 700) : Math.max(700, began + EVERY - Date.now()));
    };
    again.current = next;
    const back = () => { if (!document.hidden) next(); };
    document.addEventListener('visibilitychange', back);
    next();
    return () => { over = true; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [paused]);
  return { ...state, refresh: () => again.current() };
}

/** The last few minutes, one bar for each reading. The newest is on the right. */
function Past({ list, tone }) {
  const top = Math.max(1, ...list);
  return <div aria-hidden="true" className="flex h-6 items-end gap-0.5">{Array.from({ length: KEEP }, (_, i) => { const v = list[list.length - KEEP + i]; return <i key={i} className={cn('min-w-0 flex-1', v == null ? 'h-0.5 bg-muted' : tone)} style={v == null ? undefined : { height: `${Math.max(8, (v / top) * 100)}%` }} />; })}</div>;
}
function State({ level }) { const { name, Icon, text } = LEVEL[level ?? 'none']; return <span className={cn('flex items-center gap-2 text-sm font-medium', text)}><Icon className="size-4 shrink-0" aria-hidden="true" />{name}</span>; }

function Card({ id, part, figure, unit, children, facts }) {
  return (
    <section aria-label={NAMES[id]} className="flex flex-col gap-3 bg-background px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{NAMES[id]}</h3><State level={part.level} /></div>
      {part.missing ? <div className="grid gap-2"><p className="font-medium">{part.missing}</p><p className="text-sm text-muted-foreground">{part.fix}</p></div> : <>
        <p className="display text-3xl tabular-nums">{figure}{unit && <>{' '}<span className="ml-1 font-sans text-base font-normal tracking-normal text-muted-foreground">{unit}</span></>}</p>
        {children}
        <div className="grid gap-2 text-sm"><p>{part.text}</p>{part.fix && <p><strong>What to do: </strong>{part.fix}</p>}</div>
        <dl className="mt-auto grid gap-1 border-t pt-3 text-sm">{facts.filter(([, v]) => v != null).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>)}</dl>
      </>}
    </section>
  );
}

/** Shows a server in Explore, on one of its collections if there's a `ns`. */
async function lookInside(server, ns) {
  const app = get();
  let side = ['source', 'target'].find((s) => app[s] && (app[s].saved === server.id || app[s].id === server.id));
  if (!side) { side = freeSide(app.saved.find((c) => c.id === server.id)); await connectSide(side, { saved: server.id }); }
  if (ns) { const dot = ns.indexOf('.'); openAt(get()[side], { db: ns.slice(0, dot), name: ns.slice(dot + 1) }); }
  set({ side: { ...get().side, explore: side } });
  go('explore');
}
const starter = (op) => (op.app === 'mongoman' ? 'MongoMan' : op.app ?? 'An app without a name');
function Slow({ part, server }) {
  // What stands out most comes first in "What we can tell".
  const [ops, sort] = useSort(part.ops ?? [], { kind: (op) => op.kind, ns: (op) => op.ns, seconds: (op) => op.seconds, told: (op) => (op.waiting ? 0 : op.scan ? 1 : op.fields.length ? 2 : 3), app: starter });
  if (part.missing) return <Note title={part.missing} detail={part.fix} />;
  const canOpen = (ns) => ns.includes('.') && !/^(admin|local|config)\./.test(ns) && !ns.includes('.system.');
  return (
    <>
      {part.mine && <Note title="You only see your own work here" detail={'Your user isn\'t allowed to see what others are running.'} fix={'Ask an admin to give it the "clusterMonitor" role. That role only reads.'} />}
      {!part.total ? <p className="flex items-center gap-3"><CircleCheck className="size-5 shrink-0 text-good" aria-hidden="true" />{part.mine ? 'None of your own work has been running for more than a second.' : 'Nothing has been running for more than a second.'}</p> : <>
        <p className="max-w-[75ch] text-muted-foreground">Work that has been going for more than a second. Imports, backups and new indexes can take long and still be fine. A search shouldn't.</p>
        <Table>
          <TableHeader><TableRow><SortHead sort={sort} by="kind">What</SortHead><SortHead sort={sort} by="ns">Where</SortHead><SortHead sort={sort} by="seconds" right>Running for</SortHead><SortHead sort={sort} by="told">What we can tell</SortHead><SortHead sort={sort} by="app">Started by</SortHead></TableRow></TableHeader>
          <TableBody>{ops.map((op) => (
            <TableRow key={op.id} className="align-top" onContextMenu={offer(() => (op.ns ? [copyItem('Copy name', op.ns, 'Name copied')] : []), true)}>
              <TableCell className="font-medium">{op.kind}{op.progress != null && `, ${op.progress}%`}</TableCell>
              <TableCell className="whitespace-normal">{canOpen(op.ns) ? <NameButton onClick={() => lookInside(server, op.ns).catch(showError)}>{op.ns}</NameButton> : op.ns || '–'}</TableCell>
              <TableCell className="text-right tabular-nums">{lasting(op.seconds)}</TableCell>
              <TableCell className="min-w-64 whitespace-normal">
                {op.waiting && <p className="font-medium text-warn">Waiting for other work to finish first.</p>}
                {op.scan && <p>Reads the whole collection.{op.fields.length > 0 && ` An index on ${op.fields.join(', ')} could help.`}</p>}
                {!op.scan && op.fields.length > 0 && <p>Looks at {op.fields.join(', ')}.</p>}
                {!op.waiting && !op.scan && !op.fields.length && <span className="text-muted-foreground">Nothing unusual</span>}
              </TableCell>
              <TableCell className="whitespace-normal"><span className="block break-all">{starter(op)}</span>{op.from && <span className="block text-sm text-muted-foreground">{op.from}</span>}</TableCell>
            </TableRow>))}</TableBody>
        </Table>
        {part.total > part.ops.length && <p className="text-muted-foreground">The {part.ops.length} longest of {num(part.total)}.</p>}
      </>}
    </>
  );
}

const joined = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]);
const troubled = (v) => Object.keys(NAMES).filter((k) => v[k].level === v.level).map((k) => NAMES[k].toLowerCase());
function verdict(v) {
  const hidden = v.unknown ? ` ${v.unknown} of the 5 checks can't be seen from here.` : '';
  if (!v.level) return ['info', 'We can\'t tell how this server is doing', 'It answers, but it doesn\'t show its figures to your user.'];
  if (v.level === 'good') return ['good', v.unknown ? 'What we can see looks fine' : 'This server is doing fine', `Nothing needs your attention.${hidden}`];
  return [v.level, v.level === 'bad' ? 'This server needs attention' : 'Something to keep an eye on', `Look at ${joined(troubled(v))} below.${hidden}`];
}
const STATE = { failed: { name: 'Can\'t connect', Icon: CircleAlert, text: 'text-destructive' }, password: { name: 'Needs its password', Icon: KeyRound, text: 'text-warn' } };
const RANK = (c) => (c.state === 'ok' ? { bad: 0, warn: 2, good: 4 }[c.view.level] ?? 3 : { failed: 1, password: 5, connecting: 6 }[c.state]);

/** One server in a few words. Choosing it shows the rest below. */
function Server({ server: c, chosen, onChoose, onShow }) {
  const v = c.state === 'ok' ? c.view : null;
  const group = useApp().saved.find((s) => s.id === c.id)?.group;
  const other = STATE[c.state];
  const part = (k, text) => (v[k].missing ? 'Not known' : text);
  return (
    <button type="button" aria-pressed={chosen} onClick={onChoose} onContextMenu={offer(() => [
      { label: 'Right now', Icon: Activity, run: () => onShow('now') }, { label: 'Slow operations', Icon: Timer, run: () => onShow('slow') }, { label: 'Past days', Icon: CalendarDays, run: () => onShow('past') }, null,
      ...(c.state === 'ok' ? [{ label: 'Explore its data', Icon: Compass, run: () => lookInside(c) }] : []), ...(c.unsaved ? [] : copyItems({ id: c.id }, c.hasPassword)),
    ])} className={cn('relative grid w-full content-start gap-1.5 border-b px-6 py-3 text-left transition-colors hover:bg-raised focus-visible:-outline-offset-2', chosen && 'bg-raised shadow-[inset_3px_0_0_var(--foreground)]')}>
      <span className="flex items-start justify-between gap-x-4 *:last:shrink-0"><span className="min-w-0 font-semibold break-words">{c.name}</span>
        {c.state === 'connecting' ? <span className="flex items-center gap-2 text-sm text-muted-foreground"><Dots />Connecting</span> : c.old ? <span className="flex items-center gap-2 text-sm text-muted-foreground"><Dots />Updating</span> : other ? <span className={cn('flex items-center gap-2 text-sm font-medium', other.text)}><other.Icon className="size-4 shrink-0" aria-hidden="true" />{other.name}</span> : <State level={v.level} />}</span>
      {(group || c.address !== c.name) && <span className="text-sm wrap-anywhere text-muted-foreground">{group && <span className="font-medium text-foreground">{group}</span>}{group && c.address !== c.name && ', '}{c.address !== c.name && c.address}</span>}
      {/* Always two lines high, so the servers below stay where they are when this one answers. */}
      {v ? <span className="appear grid min-h-10 grid-cols-2 gap-x-4 text-sm tabular-nums">
        {[['Memory', part('memory', `${Math.round(v.memory.percent)}% memory`)], ['Connections', part('connections', `${num(v.connections.open)} connections`)], ['Load', part('load', `${num(whole(v.load.rate))} a second`)], ['Disk', part('disk', `${size(v.disk.free)} free`)]].map(([k, text]) => <span key={k}><span className="sr-only">{k}: </span>{text}</span>)}
      </span> : c.state === 'connecting' ? <span className="grid min-h-10 grid-cols-2 content-around gap-x-4"><span className="sr-only">Taking the first reading.</span>{[0, 1, 2, 3].map((i) => <Bone key={i} i={i} className="h-2.5" />)}</span>
        : <span className="appear min-h-10 text-sm text-muted-foreground">{c.state === 'failed' ? c.error.title : 'It isn\'t remembered, so it can\'t connect by itself.'}</span>}
    </button>
  );
}

/** The same shape as what's about to come. */
function Soon({ children, tab }) {
  const four = useWide(74);
  return (
    <div className="late">
      <p role="status" className="flex min-h-20 items-center gap-3 border-b px-6 py-4 text-muted-foreground"><Dots />{children}</p>
      {tab === 'now' ? <div className="cells border-b" style={{ gridTemplateColumns: `repeat(${four ? 4 : 2}, minmax(0, 1fr))` }}>{['memory', 'connections', 'load', 'disk'].map((id, i) => (
        <div key={id} className="flex flex-col gap-3 bg-background px-5 py-4"><p className="font-semibold">{NAMES[id]}</p><Bone i={i} className="my-1 h-7 w-24" /><Bone i={i} className="h-6 w-full" /><Bone i={i + 1} className="mt-1 w-full" /><Bone i={i + 1} className="w-2/3" />
          <div className="mt-auto grid gap-3 border-t pt-4 pb-1">{[0, 1, 2, 3].map((n) => <div key={n} className="flex justify-between"><Bone i={i + n} className="w-24" /><Bone i={i + n} className="w-12" /></div>)}</div></div>))}</div>
        : <div className="grid gap-5 px-6 py-5">{[0, 1, 2, 3].map((n) => <Bone key={n} i={n} className="w-full" />)}</div>}
    </div>
  );
}

function Details({ view: v, past }) {
  const four = useWide(74);
  const [kind, title, detail] = verdict(v);
  const tone = (p) => LEVEL[p.level ?? 'none'].bar;
  const meter = (id, what) => v[id].percent != null && <Meter value={Math.round(v[id].percent)} label={what} tone={tone(v[id])} />;
  return (
    <>
      <div className="border-b px-6 py-4"><Note kind={kind} title={title} detail={`${detail} ${[`MongoDB ${v.server.version}`, v.server.uptime != null && `up for ${lasting(v.server.uptime)}`, v.server.cores && plural(v.server.cores, 'processor core')].filter(Boolean).join(', ')}.`} /></div>
        <div className="cells border-b" style={{ gridTemplateColumns: `repeat(${four ? 4 : 2}, minmax(0, 1fr))` }}>
            <Card id="memory" part={v.memory} figure={`${Math.round(v.memory.percent)}%`} unit="full" facts={[['Used', size(v.memory.used)], ['MongoDB may use', size(v.memory.max)], ['Waiting to be saved', `${v.memory.unsaved}%`], ['MongoDB in total', v.memory.process && size(v.memory.process)], ['Computer\'s memory', v.memory.computer && size(v.memory.computer)]]}>{meter('memory', 'Working memory in use')}</Card>
            <Card id="connections" part={v.connections} figure={num(v.connections.open)} unit="open" facts={[['Working right now', num(v.connections.active)], ['Most it allows', num(v.connections.max)]]}>{meter('connections', 'Connections in use')}</Card>
            <Card id="load" part={v.load} figure={num(whole(v.load.rate))} unit="a second" facts={[['Reads a second', num(whole(v.load.reads))], ['Writes a second', num(whole(v.load.writes))], ['Other work', num(whole(v.load.other))], ['Average read', ms(v.load.readMs)], ['Average write', ms(v.load.writeMs)], ['Waiting in line', num(v.load.queue)]]}><Past list={past} tone={tone(v.load)} /></Card>
            <Card id="disk" part={v.disk} figure={size(v.disk.free)} unit="free" facts={[['In use', size(v.disk.used)], ['Size of the disk', size(v.disk.max)], ['Fullest shard', v.disk.shard]]}>{meter('disk', 'Disk space in use')}</Card>
          </div>
    </>
  );
}

/** A server that isn't connected, and the one thing that would help. */
function Trouble({ server: c, onDone }) {
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => setError(null), [c.id]);
  const via = async (body) => { const r = await api('health/open', { id: c.id, ...body }); loadSaved(); if (r.problem) showError(r.problem); await onDone(); };
  const now = error ?? c.error;
  const login = c.hasPassword && (c.state === 'password' || /password/i.test(now?.title ?? ''));
  const buttons = <Row className="mt-2">
    {login ? <Button size="sm" onClick={() => setDialog({})}>Type the password</Button> : <Act size="sm" variant="outline" busy="Connecting…" onError={setError} onAct={() => via({})}>Try again now</Act>}
    {now?.direct && <Act size="sm" variant="outline" busy="Connecting…" onError={setError} onAct={() => via({ direct: now.direct })}>Connect directly to {now.direct}</Act>}
  </Row>;
  return (
    <div className="px-6 py-5">
      {c.state === 'password' ? <Note kind="warn" title="This server needs its password" detail={'Type it once, and tick "Remember the password" to have it connect by itself from then on.'}>{buttons}</Note> : <ErrorNote error={now}>{buttons}</ErrorNote>}
      {dialog && <OpenDialog entry={c} via={via} onClose={() => setDialog(null)} />}
    </div>
  );
}

function summary(list) {
  const waiting = list.filter((c) => c.state === 'connecting').length;
  if (waiting) return `Connecting to ${waiting === list.length ? plural(waiting, 'server') : `${waiting} more`}…`;
  const count = (f, one, many) => { const n = list.filter(f).length; return n ? `${n} ${n === 1 ? one : many}` : null; };
  const level = (l) => (c) => c.state === 'ok' && c.view.level === l;
  return joined([count(level('bad'), 'needs attention', 'need attention'), count(level('warn'), 'to keep an eye on', 'to keep an eye on'), count((c) => c.state === 'failed', 'can\'t be reached', 'can\'t be reached'), count((c) => c.state === 'password', 'needs its password', 'need their password'), count(level(null), 'doesn\'t show its figures', 'don\'t show their figures'), count(level('good'), 'doing fine', 'doing fine')].filter(Boolean));
}

export function Health() {
  const [tab, setTab] = useState('now');
  const [paused, setPaused] = useState(false);
  const { list, past, error, refresh } = useServers(paused);
  const [picked, setPicked] = useState(last.picked);
  const [waited, setWaited] = useState(false);
  const settled = list?.length > 0 && list.every((c) => c.state !== 'connecting');
  const worst = list?.length ? [...list].sort((a, b) => RANK(a) - RANK(b))[0] : null;
  const current = list?.find((c) => c.id === picked) ?? (list?.length === 1 ? list[0] : null);
  useEffect(() => { const timer = setTimeout(() => setWaited(true), PATIENCE); return () => clearTimeout(timer); }, []);
  // The one that needs you most is opened first, without waiting long for a server that's slow or gone. After that it only changes when you choose another.
  const canChoose = settled || (waited && worst && worst.state !== 'connecting');
  useEffect(() => { if (canChoose && !current) setPicked(worst.id); }, [canChoose, worst?.id, current?.id]);
  useEffect(() => { last.picked = picked; }, [picked]);
  const words = list?.length ? summary(list) : '';
  const told = useRef('');
  useEffect(() => { if (settled && told.current !== words) { told.current = words; say(words); } }, [settled, words]);
  const answered = list?.filter((c) => c.state !== 'connecting').length;
  const newest = Math.max(0, ...(list ?? []).map((c) => c.view?.at ?? 0));
  return (
    <Screen>
      <Intro title={<>Server <span className="text-from">health</span></>} art="health">How all your saved servers are doing right now, in plain words. It connects by itself and only reads.</Intro>
      {!list && !error && <Waiting>Looking up your saved servers…</Waiting>}
      {error && <div className="px-6 py-5"><ErrorNote error={error} /></div>}
      {list?.length === 0 && <Section title="Your servers"><Note title="No saved connections yet" detail="Save a connection once, and its health shows up here by itself."><Row className="mt-2"><Button size="sm" onClick={() => go('connections')}>Add a connection</Button></Row></Note></Section>}
      {list?.length > 0 && <Panes cols="21rem 1fr">
        <Section title="Your servers" bare meta={<Button variant="ghost" size="sm" className="-mr-4" onClick={() => setPaused(!paused)}>{paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{paused ? 'Continue' : 'Pause'}</Button>}>
          <div className="relative border-b px-6 py-3"><p className="font-medium">{words}</p><p className="text-sm text-muted-foreground tabular-nums">{paused ? 'Paused.' : 'Every 5 seconds.'}{newest > 0 && ` Read at ${new Date(newest).toLocaleTimeString()}`}</p>
            <span aria-hidden="true" className={cn('absolute bottom-0 left-0 h-0.5 bg-to transition-[width,opacity] duration-500', settled && 'opacity-0')} style={{ width: `${(answered / list.length) * 100}%` }} /></div>
          <div role="group" aria-label="Choose a server">{list.map((c) => <Server key={c.id} server={c} chosen={c.id === current?.id} onChoose={() => setPicked(c.id)} onShow={(what) => { setPicked(c.id); setTab(what); }} />)}</div>
        </Section>
        <Section title={current?.name ?? 'Your servers now'} bare meta={<Segments label="What to show" value={tab} onChange={setTab} options={[['now', 'Right now'], ['slow', current?.view?.slow.total ? `Slow operations (${num(current.view.slow.total)})` : 'Slow operations'], ['past', 'Past days']]} />}>
          {!current ? <Soon tab={tab}>Waiting for the first servers to answer…</Soon> : tab === 'past' ? <PastDays server={current} /> : ['failed', 'password'].includes(current.state) ? <Trouble server={current} onDone={() => (paused ? setPaused(false) : refresh())} />
            : !current.view ? <Soon tab={tab}>Connecting to {current.name}…</Soon>
              : tab === 'slow' ? <div className="appear grid gap-5 px-6 py-5"><Slow part={current.view.slow} server={current} /></div> : <div key={current.id} className="appear"><Details view={current.view} past={past[current.id]?.rates ?? []} /></div>}
        </Section>
      </Panes>}
    </Screen>
  );
}
