import { useEffect, useId, useState } from 'react';
import { Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { cn } from 'cn';
import { api, ask, go, loadSaved, showError, tell, useApp } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { useInventory } from '@/lib/inventory';
import { Meter, share } from '@/components/tasks/progress-tree';
import { Act, ErrorNote, Field, Note, Panes, Row, Section, useWide } from '@/components/common/bits';
import { SaveTo } from '@/components/common/folder';
import { LockFields, lockReady, noLock } from '@/components/tasks/lock';
import { Stream } from '@/components/common/pixels';
import { byGroup, Remember } from '@/components/connections/saved';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const when = (at) => new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const clock = (at) => new Date(`2000-01-01T${at}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const often = (s) => (s.every === 'hours' ? 'every 6 hours' : s.every === 'day' ? `every day at ${clock(s.at)}` : `every ${DAYS[s.weekday]} at ${clock(s.at)}`);

/** How far a running one is, or null while that isn't known. */
export const savedPercent = ({ step, documents, found }) => (step === 'connecting' || found == null ? null : share(documents, found, step === 'checking'));

/** The schedules, kept up to date while the page is open. */
export function useSchedules() {
  const [list, setList] = useState(null);
  // Looks more often when one is running or about to start, so its progress can be seen.
  const lively = list?.some((s) => s.running || (s.on && s.next < Date.now() + 15_000));
  useEffect(() => {
    const look = () => api('schedules').then(setList, () => {});
    look();
    const timer = setInterval(look, lively ? 1000 : 10_000);
    return () => clearInterval(timer);
  }, [lively]);
  return [list, setList];
}

function Select({ label, hint, children, ...props }) {
  const id = useId();
  return <div className="grid content-start gap-2 [&_[data-slot=native-select-wrapper]]:w-full"><Label htmlFor={id} className="text-base">{label}</Label><NativeSelect id={id} className="w-full" {...props}>{children}</NativeSelect>{hint && <p className="text-sm text-muted-foreground">{hint}</p>}</div>;
}

/** `every` is how often a new one runs to begin with. */
function ScheduleDialog({ entry, every = 'day', prefer, onClose, onSaved }) {
  const { saved, source, target, folders } = useApp();
  const [f, setF] = useState(() => (entry ? { ...entry, folder: entry.place, keep: entry.keep ?? 0, one: Boolean(entry.db), db: entry.db ?? '' } : { connection: prefer ?? saved[0]?.id, one: false, db: '', every, at: '02:00', weekday: 0, keep: 0, folder: '' }));
  const [remember, setRemember] = useState(true);
  const [lock, setLock] = useState({ ...noLock, on: Boolean(entry?.locked) });
  const [error, setError] = useState(null);
  const id = useId();
  const edit = (patch) => setF((old) => ({ ...old, ...patch }));
  const chosen = saved.find((c) => c.id === f.connection);
  const live = source?.saved === f.connection ? 'source' : target?.saved === f.connection ? 'target' : null;
  const { items } = useInventory(live);
  const locked = chosen?.hasPassword && !chosen.remembered;
  const ready = chosen && (!f.one || f.db.trim()) && (f.every === 'hours' || f.at) && !(locked && (chosen.needsPassword || !remember)) && lockReady(lock, entry?.locked);
  const save = async () => {
    setError(null);
    onSaved(await api('schedules/save', { id: entry?.id, connection: f.connection, db: f.one ? f.db.trim() : null, every: f.every, at: f.at, weekday: Number(f.weekday ?? 0), keep: Number(f.keep) || null, folder: f.folder, remember: locked && remember, locked: lock.on, password: lock.password || undefined }));
    loadSaved();
    tell('Schedule saved');
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{entry ? 'Edit this schedule' : 'Back up automatically'}</DialogTitle><DialogDescription>It runs while MongoMan is open. If the app was closed at that time, the backup starts the next time you open it.</DialogDescription></DialogHeader>
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (ready) save().catch(setError); }}>
          <Select label="Server" value={f.connection} onChange={(e) => edit({ connection: e.target.value })}>{byGroup(saved).map(([group, list]) => {
            const options = list.map((c) => <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>);
            return group ? <optgroup key={group} label={group} className="bg-[Canvas] text-[CanvasText]">{options}</optgroup> : options;
          })}</Select>
          {locked && (chosen.needsPassword ? <Note kind="warn" title="This connection needs its password" detail="A schedule has to connect without asking you." fix={'Connect to it once with "Remember the password" ticked, then come back.'} /> : <Remember value={remember} onChange={setRemember} />)}
          <div className="grid gap-5 grid-cols-2">
            <Select label="What to save" value={f.one ? 'one' : 'all'} onChange={(e) => edit({ one: e.target.value === 'one' })}><NativeSelectOption value="all">All databases</NativeSelectOption><NativeSelectOption value="one">One database</NativeSelectOption></Select>
            {f.one && <><Field label="Database" list={`${id}-dbs`} value={f.db} onChange={(e) => edit({ db: e.target.value })} /><datalist id={`${id}-dbs`}>{[...new Set(items?.map((i) => i.db))].map((d) => <option key={d} value={d} />)}</datalist></>}
          </div>
          <div className="grid gap-5 grid-cols-2">
            <Select label="How often" value={f.every} onChange={(e) => edit({ every: e.target.value, at: f.at ?? '02:00' })}><NativeSelectOption value="hours">Every 6 hours</NativeSelectOption><NativeSelectOption value="day">Every day</NativeSelectOption><NativeSelectOption value="week">Every week</NativeSelectOption></Select>
            {f.every === 'week' && <Select label="Day" value={f.weekday ?? 0} onChange={(e) => edit({ weekday: e.target.value })}>{DAYS.map((d, i) => <NativeSelectOption key={d} value={i}>{d}</NativeSelectOption>)}</Select>}
            {f.every !== 'hours' && <Field label="Time" type="time" value={f.at} onChange={(e) => edit({ at: e.target.value })} />}
          </div>
          <Select label="Old backups" value={f.keep} onChange={(e) => edit({ keep: e.target.value })} hint={Number(f.keep) ? 'Older ones made by this schedule are deleted for good, once the newest is checked. Other backups are never touched.' : 'Nothing is deleted. Keep an eye on your disk space.'}>
            <NativeSelectOption value={0}>Keep all of them</NativeSelectOption>{[...new Set([3, 7, 14, 30, Number(f.keep)])].filter(Boolean).sort((a, b) => a - b).map((n) => <NativeSelectOption key={n} value={n}>Keep the newest {n}</NativeSelectOption>)}
          </Select>
          <SaveTo folder={f.folder} fallback={folders.backup} onPick={(folder) => edit({ folder })} />
          <LockFields value={lock} onChange={setLock} kept={entry?.locked}>MongoMan remembers it for this schedule only, protected by your Windows sign-in.{entry?.locked && ' Older backups keep the password they were made with.'}</LockFields>
          <ErrorNote error={error} />
          <Row className="justify-end"><Button type="button" variant="outline" onClick={onClose}>Go back</Button><Button type="submit" disabled={!ready}>Save</Button></Row>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What a running backup has done so far. */
function Progress({ run, what }) {
  const percent = savedPercent(run);
  const facts = [['Found', run.found == null ? 'Not known' : plural(run.found, 'document')], ['Backed up', plural(run.documents, 'document')], ['Collections', `${num(run.finished)} of ${num(run.collections)}`], ['File size', size(run.bytes)]];
  return (
    <div className="grid gap-3">
      {percent != null && <Meter value={percent} label={`Backing up ${what}`} />}
      {run.step !== 'connecting' && <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">{facts.map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}</dl>}
    </div>
  );
}

const SIX_HOURS = 6 * 3600_000;
/** Midnight at the start of today and of the six days after it. */
const week = () => Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i); return d; });
/** When a schedule runs in the coming week. The first one can be late or a new try, and the others are at the chosen time. */
function runs({ every, at, weekday, next }) {
  const first = Math.max(next, Date.now());
  if (every === 'hours') return Array.from({ length: 28 }, (_, i) => first + i * SIX_HOURS);
  const [hour, minute] = at.split(':').map(Number);
  return [first, ...week().filter((d) => every === 'day' || d.getDay() === weekday).map((d) => d.setHours(hour, minute)).filter((t) => t > first)];
}
/** The coming week, with four squares to a day. A square is lit when a backup runs in those six hours, and the next one is brightest. */
function Week({ at, className }) {
  const slot = (ms) => { const d = new Date(ms); return `${d.toDateString()} ${Math.floor(d.getHours() / 6)}`; };
  const lit = new Set(at.map(slot));
  const first = at.length ? slot(at[0]) : null;
  return (
    <div aria-hidden="true" className={cn('grid grid-cols-7 gap-1.5', className)}>
      {week().map((d) => <span key={d.getTime()} className="grid grid-cols-4 gap-0.5">{[0, 1, 2, 3].map((q) => { const id = `${d.toDateString()} ${q}`; return <i key={q} className={cn('h-6', !lit.has(id) ? 'bg-muted' : id === first ? 'bg-good' : 'bg-good/45')} />; })}</span>)}
    </div>
  );
}
const WeekDays = () => <div aria-hidden="true" className="caps grid grid-cols-7 gap-1.5 text-muted-foreground">{week().map((d, i) => <span key={d.getTime()} className={cn('truncate', !i && 'text-foreground')}>{i ? d.toLocaleDateString(undefined, { weekday: 'short' }) : 'Today'}</span>)}</div>;

const STEP = { connecting: 'Connecting…', saving: 'Saving now', checking: 'Checking the new backup, before older ones are deleted' };
const COLS = 'grid grid-cols-[minmax(0,1.15fr)_minmax(0,1.5fr)_minmax(0,1fr)_14rem] gap-x-8';
/** One schedule as a line of the week. In a small window its parts are below each other. */
function Schedule({ s, wide, onList, onEdit }) {
  const id = useId();
  const act = (name, body) => async () => onList(await api(`schedules/${name}`, { id: s.id, ...body }));
  const what = `${s.db ?? 'All databases'} on ${s.name}`;
  const bad = s.last && !s.last.ok;
  return (
    <li className="relative grid min-w-0 gap-4 border-b px-6 py-4">
      <div className={wide ? cn(COLS, 'items-center') : 'grid gap-4'}>
        <div className="flex min-w-0 items-start gap-4"><label htmlFor={id} className="sr-only">Run {what} automatically</label><Switch id={id} className="mt-0.5" checked={s.on} onCheckedChange={(on) => act('turn', { on })().catch(showError)} />
          <div className="min-w-0"><p className="font-semibold break-words">{s.db ?? 'All databases'}</p><p className="text-sm break-words text-muted-foreground">{s.name}, {often(s)}</p>
            <p className="text-sm text-muted-foreground">{s.keep ? `Keeps the newest ${s.keep}` : 'Keeps all of them'}, {num(s.kept)} so far{s.locked && <>. <Lock className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />Locked</>}</p></div></div>
        <div className="grid min-w-0 gap-2">{!wide && <WeekDays />}<Week at={s.on ? runs(s) : []} /></div>
        <div className="grid min-w-0 gap-0.5 text-sm">
          <p className="font-medium">{s.running ? STEP[s.running.step] : s.on ? `${s.retrying ? 'Trying again' : 'Next'}: ${when(Math.max(s.next, Date.now()))}` : 'Paused'}</p>
          {s.last?.ok && !s.running ? <><p className="text-good">Last one worked: {when(s.last.at)}, {size(s.last.size)}</p>
            {s.last.documents != null && <p className="text-muted-foreground">{s.last.found != null && `Found ${plural(s.last.found, 'document')}. `}Backed up {plural(s.last.documents, 'document')}.</p>}</> : bad ? <p className="text-warn">The last one didn't work</p> : !s.last && !s.running && <p className="text-muted-foreground">Hasn't run yet</p>}
        </div>
        <Row className="gap-1"><Act size="sm" variant="outline" disabled={Boolean(s.running)} aria-label={`Back up ${what} now`} onAct={act('run')} onError={showError}>Back up now</Act>
          <Button size="icon" variant="ghost" aria-label={`Edit the schedule for ${what}`} title="Edit" onClick={onEdit}><Pencil aria-hidden="true" /></Button>
          <Button size="icon" variant="ghost" aria-label={`Remove the schedule for ${what}`} title="Remove" onClick={() => ask('Remove this schedule?', `${what} won't be saved automatically any more. The backups it made stay where they are.`, 'Remove', async () => { await act('remove')(); tell('Schedule removed'); }, true)}><Trash2 aria-hidden="true" /></Button></Row>
      </div>
      {s.running && <Progress run={s.running} what={what} />}
      {bad && <Note kind="warn" title={`The last one didn't work: ${s.last.problem.title}`} detail={[when(s.last.at), s.last.problem.detail].filter(Boolean).join('. ')} fix={s.last.problem.fix} />}
      {s.last?.left?.length > 0 && <Note kind="warn" title="Time-series collections aren't in this backup" detail={s.last.left.join(', ')} />}
      {s.last?.warning && <Note kind="warn" title={s.last.warning} />}
      {s.running && savedPercent(s.running) == null && <Stream />}
    </li>
  );
}

/** The three ways to begin, each with the week it would give you. */
const STARTS = [['hours', 'Every 6 hours', 'For data that changes all day. You never lose more than a few hours.'], ['day', 'Every day', 'Right for most apps. Pick a quiet moment, such as the middle of the night.'], ['week', 'Every week', 'For data that hardly changes, or as an extra copy.']];
function Starts({ onPick }) {
  const night = new Date(); night.setDate(night.getDate() + 1); night.setHours(2, 0, 0, 0);
  return (
    <div className="cells border" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 18rem), 1fr))' }}>
      {STARTS.map(([every, title, text]) => (
        <button key={every} type="button" onClick={() => onPick(every)} className="group grid content-start gap-4 bg-background p-6 text-left transition-colors hover:bg-raised focus-visible:-outline-offset-2">
          <Week at={runs({ every, at: '02:00', weekday: night.getDay(), next: every === 'hours' ? Date.now() : night.getTime() })} />
          <span className="grid gap-1.5"><span className="display text-2xl">{title}</span><span className="text-muted-foreground">{text}</span></span>
          <span className="caps mt-auto flex items-center gap-2"><Plus className="size-4" aria-hidden="true" />Set it up</span>
        </button>))}
    </div>
  );
}

const FACTS = [
  ['If the app is closed', 'One backup is made the next time you open MongoMan.'],
  ['If a backup fails', 'It\'s tried twice more, ten minutes apart. The reason is shown here and on Home.'],
  ['If you keep only the newest', 'An old one is only deleted once the new one is checked. Other files are left alone.'],
  ['While it runs', 'You can keep using the app. The server is only read.'],
];
/** What's good to know, in one strip at the bottom of the page. */
const Facts = () => <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-8 gap-y-3 border-t px-6 py-3 text-sm">{FACTS.map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="text-muted-foreground">{d}</dd></div>)}</dl>;

/** The Automatic part of the Back up page: every schedule on one week. */
export function Schedules({ list, onList, prefer }) {
  const wide = useWide(76);
  const { saved } = useApp();
  const [editing, setEditing] = useState(null);
  const add = <Button size="sm" variant="outline" onClick={() => setEditing({})}><Plus aria-hidden="true" />Add a schedule</Button>;
  return (
    <>
      <Panes><Section title={list?.length ? 'The coming week' : 'Automatic backups'} bare meta={list?.length > 0 && <Row className="justify-end"><span>{list.filter((s) => s.on).length} of {list.length} on</span>{saved.length > 0 && add}</Row>}>
        {list && !saved.length && <div className="px-6 py-5"><Note title="Save a connection first" detail="A schedule needs one, so it can connect by itself."><Button size="sm" variant="outline" onClick={() => go('connections')}>Go to Connections</Button></Note></div>}
        {list?.length > 0 ? <>
          {wide && <div className={cn(COLS, 'border-b px-6 py-2')}><span /><WeekDays /></div>}
          <ul>{list.map((s) => <Schedule key={s.id} s={s} wide={wide} onList={onList} onEdit={() => setEditing(s)} />)}</ul>
        </> : list && saved.length > 0 && <div className="grid gap-5 px-6 py-5"><p className="text-lg">How often should MongoMan make a backup for you?</p><Starts onPick={(every) => setEditing({ every })} /></div>}
      </Section></Panes>
      <Facts />
      {editing && <ScheduleDialog entry={editing.id ? editing : null} every={editing.every} prefer={prefer} onSaved={onList} onClose={() => setEditing(null)} />}
    </>
  );
}
