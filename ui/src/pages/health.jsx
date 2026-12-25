import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, CircleHelp, KeyRound, Pause, Play, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { api, get, go, loadSaved, say, set, showError } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { openAt } from '@/lib/places';
import { Act, ErrorNote, Intro, NameButton, Note, Row, Section, useWide } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { PastDays } from '@/components/common/past';
import { Dots, Stream, Waiting } from '@/components/common/pixels';
import { Meter } from '@/components/tasks/progress-tree';
import { connectSide, freeSide, OpenDialog } from '@/components/connections/saved';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

const EVERY = 5000;
const KEEP = 40;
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

/** Asks about every server now and then again every few seconds, but not while nobody is looking. */
function useServers(paused) {
  const [state, setState] = useState({ list: null, past: {}, error: null });
  const again = useRef(() => {});
  useEffect(() => {
    if (paused) return undefined;
    let timer, over = false, began = 0;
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
            const past = {};
            for (const c of list) {
              const old = s.past[c.id] ?? { at: 0, rates: [] };
              past[c.id] = c.view && c.view.at !== old.at ? { at: c.view.at, rates: c.view.load.rate == null ? old.rates : [...old.rates, c.view.load.rate].slice(-KEEP) } : old;
            }
            return { list, past, error: null };
          });
        } catch (error) { if (over) return; setState((s) => ({ ...s, error })); }
      }
      clearTimeout(timer);
      timer = setTimeout(next, soon ? 700 : Math.max(700, began + EVERY - Date.now()));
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
    <section aria-label={NAMES[id]} className="flex flex-col gap-4 bg-background py-7 px-10">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{NAMES[id]}</h3><State level={part.level} /></div>
      {part.missing ? <div className="grid gap-2"><p className="font-medium">{part.missing}</p><p className="text-sm text-muted-foreground">{part.fix}</p></div> : <>
        <p className="display text-4xl tabular-nums">{figure}{unit && <>{' '}<span className="ml-1 font-sans text-base font-normal tracking-normal text-muted-foreground">{unit}</span></>}</p>
        {children}
        <div className="grid gap-2"><p>{part.text}</p>{part.fix && <p><strong>What to do: </strong>{part.fix}</p>}</div>
        <dl className="mt-auto grid gap-1 border-t pt-4 text-sm">{facts.filter(([, v]) => v != null).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>)}</dl>
      </>}
    </section>
  );
}

const starter = (op) => (op.app === 'mongoman' ? 'MongoMan' : op.app ?? 'An app without a name');
function Slow({ part, server }) {
  // What stands out most comes first in "What we can tell".
  const [ops, sort] = useSort(part.ops ?? [], { kind: (op) => op.kind, ns: (op) => op.ns, seconds: (op) => op.seconds, told: (op) => (op.waiting ? 0 : op.scan ? 1 : op.fields.length ? 2 : 3), app: starter });
  if (part.missing) return <Note title={part.missing} detail={part.fix} />;
  const open = async (ns) => {
    const dot = ns.indexOf('.');
    const app = get();
    let side = ['source', 'target'].find((s) => app[s] && (app[s].saved === server.id || app[s].id === server.id));
    if (!side) { side = freeSide(); await connectSide(side, { saved: server.id }); }
    openAt(get()[side], { db: ns.slice(0, dot), name: ns.slice(dot + 1) });
    set({ side: { ...get().side, explore: side } });
    go('explore');
  };
  const canOpen = (ns) => ns.includes('.') && !/^(admin|local|config)\./.test(ns) && !ns.includes('.system.');
  return (
    <>
      {part.mine && <Note title="You only see your own work here" detail={'Your user isn\'t allowed to see what others are running.'} fix={'Ask an admin to give it the "clusterMonitor" role. That role only reads.'} />}
      {!part.total ? <p className="flex items-center gap-3"><CircleCheck className="size-5 shrink-0 text-good" aria-hidden="true" />{part.mine ? 'None of your own work has been running for more than a second.' : 'Nothing has been running for more than a second.'}</p> : <>
        <p className="max-w-[75ch] text-muted-foreground">Work that has been going for more than a second. Imports, backups and new indexes can take long and still be fine. A search shouldn't.</p>
        <Table>
          <TableHeader><TableRow><SortHead sort={sort} by="kind">What</SortHead><SortHead sort={sort} by="ns">Where</SortHead><SortHead sort={sort} by="seconds" right>Running for</SortHead><SortHead sort={sort} by="told">What we can tell</SortHead><SortHead sort={sort} by="app">Started by</SortHead></TableRow></TableHeader>
          <TableBody>{ops.map((op) => (
            <TableRow key={op.id} className="align-top">
              <TableCell className="font-medium">{op.kind}{op.progress != null && `, ${op.progress}%`}</TableCell>
              <TableCell className="whitespace-normal">{canOpen(op.ns) ? <NameButton onClick={() => open(op.ns).catch(showError)}>{op.ns}</NameButton> : op.ns || '–'}</TableCell>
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
function Server({ server: c, chosen, onChoose }) {
  const v = c.state === 'ok' ? c.view : null;
  const other = STATE[c.state];
  const part = (k, text) => (v[k].missing ? 'Not known' : text);
  return (
    <button type="button" aria-pressed={chosen} onClick={onChoose} className={cn('relative grid content-start gap-4 bg-background px-10 py-7 text-left transition-colors hover:bg-raised focus-visible:z-10', chosen && 'bg-raised [--mark:inset_0_3px_0_var(--foreground)]')}>
      <span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"><span className="min-w-0 font-semibold break-words">{c.name}</span>
        {c.state === 'connecting' ? <span className="flex items-center gap-2 text-sm text-muted-foreground"><Dots />Connecting</span> : other ? <span className={cn('flex items-center gap-2 text-sm font-medium', other.text)}><other.Icon className="size-4 shrink-0" aria-hidden="true" />{other.name}</span> : <State level={v.level} />}</span>
      {c.address !== c.name && <span className="-mt-3 text-sm break-all text-muted-foreground">{c.address}</span>}
      {v ? <span className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm tabular-nums">
        {[['Memory', part('memory', `${Math.round(v.memory.percent)}% full`)], ['Connections', part('connections', `${num(v.connections.open)} open`)], ['Load', part('load', `${num(whole(v.load.rate))} a second`)], ['Disk', part('disk', `${size(v.disk.free)} free`)]].map(([k, text]) => <span key={k}><span className="block text-muted-foreground">{k}</span>{text}</span>)}
      </span> : <span className="text-sm text-muted-foreground">{c.state === 'failed' ? c.error.title : c.state === 'password' ? 'It isn\'t remembered, so it can\'t connect by itself.' : 'Taking the first reading.'}</span>}
      {c.state === 'connecting' && <Stream />}
    </button>
  );
}

function Details({ server, view: v, past }) {
  const four = useWide(74);
  const [kind, title, detail] = verdict(v);
  const tone = (p) => LEVEL[p.level ?? 'none'].bar;
  const meter = (id, what) => v[id].percent != null && <Meter value={Math.round(v[id].percent)} label={what} tone={tone(v[id])} />;
  return (
    <>
      <Section title={server.name} meta={[`MongoDB ${v.server.version}`, v.server.uptime != null && `Up for ${lasting(v.server.uptime)}`, v.server.cores && plural(v.server.cores, 'processor core')].filter(Boolean).join(', ')} bare>
        <div className="border-b px-10 py-6"><Note kind={kind} title={title} detail={detail} /></div>
        <div className="cells border-b" style={{ gridTemplateColumns: `repeat(${four ? 4 : 2}, minmax(0, 1fr))` }}>
            <Card id="memory" part={v.memory} figure={`${Math.round(v.memory.percent)}%`} unit="full" facts={[['Used', size(v.memory.used)], ['MongoDB may use', size(v.memory.max)], ['Waiting to be saved', `${v.memory.unsaved}%`], ['MongoDB in total', v.memory.process && size(v.memory.process)], ['Computer\'s memory', v.memory.computer && size(v.memory.computer)]]}>{meter('memory', 'Working memory in use')}</Card>
            <Card id="connections" part={v.connections} figure={num(v.connections.open)} unit="open" facts={[['Working right now', num(v.connections.active)], ['Most it allows', num(v.connections.max)]]}>{meter('connections', 'Connections in use')}</Card>
            <Card id="load" part={v.load} figure={num(whole(v.load.rate))} unit={whole(v.load.rate) === 1 ? 'operation a second' : 'operations a second'} facts={[['Reads a second', num(whole(v.load.reads))], ['Writes a second', num(whole(v.load.writes))], ['Other, such as check-ins', num(whole(v.load.other))], ['Average read', ms(v.load.readMs)], ['Average write', ms(v.load.writeMs)], ['Waiting in line', num(v.load.queue)]]}><Past list={past} tone={tone(v.load)} /></Card>
            <Card id="disk" part={v.disk} figure={size(v.disk.free)} unit="free" facts={[['Used, by everything on it', size(v.disk.used)], ['Size of the disk', size(v.disk.max)], ['Fullest shard', v.disk.shard]]}>{meter('disk', 'Disk space in use')}</Card>
          </div>
      </Section>
      <Section title="Slow operations"><Slow part={v.slow} server={server} /></Section>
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
    <Section title={c.name}>
      {c.state === 'password' ? <Note kind="warn" title="This server needs its password" detail={'Type it once, and tick "Remember the password" to have it connect by itself from then on.'}>{buttons}</Note> : <ErrorNote error={now}>{buttons}</ErrorNote>}
      {dialog && <OpenDialog entry={c} via={via} onClose={() => setDialog(null)} />}
    </Section>
  );
}

function summary(list) {
  const waiting = list.filter((c) => c.state === 'connecting').length;
  if (waiting) return `Connecting to ${waiting === list.length ? plural(waiting, 'server') : `${waiting} more`}…`;
  const count = (f, one, many) => { const n = list.filter(f).length; return n ? `${n} ${n === 1 ? one : many}` : null; };
  const level = (l) => (c) => c.state === 'ok' && c.view.level === l;
  return joined([count(level('bad'), 'needs attention', 'need attention'), count(level('warn'), 'to keep an eye on', 'to keep an eye on'), count((c) => c.state === 'failed', 'can\'t be reached', 'can\'t be reached'), count((c) => c.state === 'password', 'needs its password', 'need their password'), count(level(null), 'doesn\'t show its figures', 'don\'t show their figures'), count(level('good'), 'doing fine', 'doing fine')].filter(Boolean));
}

/** Fills whole rows where that's possible, so no server is left on a line of its own. */
function columns(count, most) {
  if (count <= most) return count;
  for (let c = most; c > 1; c--) if (count % c === 0) return c;
  return most;
}

export function Health() {
  const six = useWide(112);
  const four = useWide(74);
  const [paused, setPaused] = useState(false);
  const { list, past, error, refresh } = useServers(paused);
  const [picked, setPicked] = useState(null);
  const settled = list?.length > 0 && list.every((c) => c.state !== 'connecting');
  const worst = list?.length ? [...list].sort((a, b) => RANK(a) - RANK(b))[0] : null;
  const current = list?.find((c) => c.id === picked) ?? worst;
  // The one that needs you most is opened first. After that it only changes when you choose another.
  useEffect(() => { if (settled && !list.some((c) => c.id === picked)) setPicked(worst.id); }, [settled, worst?.id]);
  const words = list?.length ? summary(list) : '';
  const told = useRef('');
  useEffect(() => { if (settled && told.current !== words) { told.current = words; say(words); } }, [settled, words]);
  const newest = Math.max(0, ...(list ?? []).map((c) => c.view?.at ?? 0));
  return (
    <>
      <Intro title={<>Server <span className="text-from">health</span></>} art="health">See how all your saved servers are doing right now, in plain words. This page connects to them by itself. It only reads, and changes nothing.</Intro>
      {!list && !error && <Waiting>Looking up your saved servers…</Waiting>}
      {error && <div className="px-10 py-8"><ErrorNote error={error} /></div>}
      {list?.length === 0 && <Section title="Your servers"><Note title="No saved connections yet" detail="Save a connection once, and its health shows up here by itself."><Row className="mt-2"><Button size="sm" onClick={() => go('connections')}>Add a connection</Button></Row></Note></Section>}
      {current && <>
        <Section title="Your servers" bare>
          <div className="flex flex-wrap items-center justify-between gap-4 border-b px-10 py-5">
            <p className="text-lg font-medium">{words}</p>
            <div className="flex items-center gap-4"><p className="text-sm text-muted-foreground tabular-nums">{paused ? 'Paused.' : 'Every 5 seconds.'}{newest > 0 && ` Read at ${new Date(newest).toLocaleTimeString()}`}</p><Button variant="outline" size="sm" onClick={() => setPaused(!paused)}>{paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{paused ? 'Continue' : 'Pause'}</Button></div>
          </div>
          <div role="group" aria-label="Choose a server" className="cells border-b" style={{ gridTemplateColumns: `repeat(${columns(list.length, six ? 6 : four ? 4 : 2)}, minmax(0, 1fr))` }}>{list.map((c) => <Server key={c.id} server={c} chosen={c.id === current.id} onChoose={() => setPicked(c.id)} />)}</div>
        </Section>
        {['failed', 'password'].includes(current.state) ? <Trouble server={current} onDone={() => (paused ? setPaused(false) : refresh())} /> : current.view ? <Details server={current} view={current.view} past={past[current.id]?.rates ?? []} /> : <Waiting kind="connect">Connecting to {current.name}…</Waiting>}
        <PastDays server={current} wide={six} />
      </>}
    </>
  );
}
