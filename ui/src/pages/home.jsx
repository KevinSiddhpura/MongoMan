import { memo, useEffect, useState } from 'react';
import { cn } from 'cn';
import { api, explore, go, set, showError, useApp } from '@/lib/store';
import { SERVER, size } from '@/lib/format';
import { BADGE, PAGE } from '@/lib/pages';
import { Act, Note, Panes, Screen, Section, Todo, useWide } from '@/components/common/bits';
import { savedPercent, useSchedules, when } from '@/components/tasks/schedules';
import { SavedList } from '@/components/connections/list';
import { freeSide } from '@/components/connections/saved';
import { AddConnection } from '@/components/connections/server';
import { Button } from '@/components/ui/button';
import { openPast } from './history';

const TOOLS = ['explore', 'health', 'move', 'people', 'compare', 'backup', 'restore', 'import', 'export'];
const RINGS = [[240, 130, 'from', 0.14, 110], [240, 320, 'teal', 0.1, 110], [310, 190, 'to', 0.16, 150], [310, 20, 'violet', 0.12, 150], [380, 300, 'rose', 0.12, 200], [380, 150, 'good', 0.1, 200]];
/** Documents going round the tools, drawn as rings of little squares. Decoration only. */
const Rings = memo(() => (
  <svg viewBox="-400 -400 800 800" aria-hidden="true" className="rings pointer-events-none absolute top-1/2 left-1/2 -z-10 w-[62rem] max-w-none -translate-1/2 [mask-image:linear-gradient(to_right,transparent_4%,black_34%)]">
    {[...new Set(RINGS.map(([r]) => r))].map((r) => <circle key={r} r={r} fill="none" stroke="var(--border)" strokeWidth="4" strokeDasharray="4 14" />)}
    {RINGS.map(([r, turn, color, share, time], i) => {
      const steps = Math.round((2 * Math.PI * r * share) / 18);
      return <g key={i} className="ring" style={{ animationDuration: `${time}s`, animationDirection: i % 2 ? 'reverse' : 'normal' }}>{Array.from({ length: steps }, (_, n) => {
        const a = (turn * Math.PI) / 180 + (n * 18) / r;
        return <rect key={n} x={r * Math.cos(a) - 3} y={r * Math.sin(a) - 3} width="6" height="6" fill={`var(--${color})`} opacity={(i % 2 ? steps - n : n + 1) / steps} />;
      })}</g>;
    })}
  </svg>
));

/** Every tool, one click away. `onPoint` hears which one you're looking at. */
const Launcher = ({ rings, onPoint }) => (
  <nav aria-label="Tools" className="relative isolate grid place-items-center" onPointerLeave={() => onPoint(null)} onBlur={() => onPoint(null)}>
    {rings && <Rings />}
    <ul className="grid grid-cols-3 gap-x-8 gap-y-[clamp(.5rem,1.6vh,1.5rem)]">{TOOLS.map((id) => {
      const { Icon, name, to, color } = PAGE[id];
      return <li key={id}><a href={`#/${id}`} aria-label={`${name} ${to}`} onPointerEnter={() => onPoint(id)} onFocus={() => onPoint(id)} className="group grid w-28 justify-items-center gap-1.5 text-center text-sm no-underline"><span aria-hidden="true" className={`tile size-[clamp(3.75rem,8.6vh,7rem)] transition-transform duration-200 group-hover:-translate-y-1 ${BADGE[color]}`}><Icon className="size-[45%]" strokeWidth={1.75} /></span><span className="font-medium text-muted-foreground transition-colors group-hover:text-foreground">{name}</span></a></li>;
    })}</ul>
  </nav>
);

const Line = ({ title, text, children }) => <li className="flex items-center justify-between gap-3 border-t py-2.5 first:border-t-0"><span className="min-w-0"><span className="block font-medium break-words">{title}</span><span className="block text-sm text-muted-foreground">{text}</span></span>{children}</li>;
const More = ({ to, children, ...props }) => <a href={`#/${to}`} className="hover:text-foreground" {...props}>{children}</a>;
const day = (at) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const ENDED = { copied: 'Finished', failed: 'Stopped with an error', paused: 'Paused' };

/** The servers you use most, whether they're connected or not. */
function Servers() {
  const app = useApp();
  const { saved } = app;
  const loose = ['source', 'target'].filter((s) => app[s] && !app[s].saved);
  return (
    <Section title="Connections" meta={saved.length > 0 && <More to="connections">Manage them</More>} className="gap-4 py-2.5">
      {saved.length + loose.length > 0 ? <div>
        {loose.length > 0 && <ul className="border-b">{loose.map((s) => <Line key={s} title={app[s].label} text={`Connected, ${SERVER[app[s].type]}`}><Button size="sm" variant="outline" aria-label={`Open ${app[s].label}`} onClick={() => explore(s)}>Open</Button></Line>)}</ul>}
        <SavedList slim action="Open" side={freeSide} onOpen={explore} /></div>
        : <><Todo items={['Connect to a server: on this computer, somewhere else, or in Atlas.', 'Give it a name, and next time it\'s one click away, right here.', 'Look around. Nothing changes unless you allow it.']} /><div><AddConnection size="sm" to={freeSide}>Connect to a server</AddConnection></div></>}
    </Section>
  );
}

function Backups({ backups }) {
  const [schedules] = useSchedules();
  const failed = schedules?.find((s) => s.on && s.last && !s.last.ok);
  const next = schedules?.find((s) => s.running) ?? schedules?.filter((s) => s.on).sort((a, b) => a.next - b.next)[0];
  const see = (backupTab) => () => set({ backupTab });
  return (
    <Section title="Latest backups" meta={backups?.length > 0 && <More to="backup" onClick={see('made')}>All backups</More>} className="gap-3 py-2.5">
      {failed && <Note kind="warn" title={`The automatic backup of ${failed.name} didn't work`} detail={failed.last.problem.title}><Button size="sm" variant="outline" onClick={() => { see('auto')(); go('backup'); }}>Take a look</Button></Note>}
      {backups?.length ? <ul>{backups.slice(0, 5).map((b) => <Line key={b.file} title={b.name.replace(/ \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d.*$/, '')} text={`${day(b.at)}, ${size(b.size)}`}><Button size="sm" variant="outline" aria-label={`Restore ${b.name}`} onClick={() => { set({ restoreFile: b.file }); go('restore'); }}>Restore</Button></Line>)}</ul>
        : backups && <><p className="text-muted-foreground">None yet. It takes one click, and gives you something to go back to.</p><div><Button size="sm" variant="outline" onClick={() => { see('now')(); go('backup'); }}>Make a backup</Button></div></>}
      {!failed && next && <p className="border-t pt-2.5 text-sm text-muted-foreground">{next.running ? `Saving ${next.name} now${savedPercent(next.running) == null ? '' : `, ${savedPercent(next.running)}%`}` : `Next automatic backup: ${next.name}, ${when(Math.max(next.next, Date.now()))}`}</p>}
    </Section>
  );
}

/** The newest moves, after any that still has to be finished. */
function Moves({ jobs }) {
  const { job } = useApp();
  return (
    <Section title="Recent moves" meta={jobs?.length > 0 && <More to="history">All moves</More>} className="gap-3 py-2.5">
      {jobs?.length ? <ul>{[...jobs].sort((a, b) => Boolean(b.canResume) - Boolean(a.canResume)).slice(0, 5).map((j) => <Line key={j.id} title={`${j.source} to ${j.target}`} text={`${day(j.createdAt)}. ${ENDED[j.status] ?? 'Running'}${j.verified === true ? ', verified' : j.verified === false ? ', differences found' : ''}`}>{j.canResume && !job && <Act size="sm" variant="outline" aria-label={`Carry on moving ${j.source} to ${j.target}`} onAct={() => openPast(j.id)} onError={showError}>Carry on</Act>}</Line>)}</ul>
        : jobs && <><p className="text-muted-foreground">None yet. Every move is kept here with its report, and a paused one can be picked up again.</p><div><Button size="sm" variant="outline" onClick={() => go('move')}>Move a database</Button></div></>}
    </Section>
  );
}

export function Home() {
  const wide = useWide(70);
  const [jobs, setJobs] = useState(null);
  const [backups, setBackups] = useState(null);
  const [tool, setTool] = useState(null);
  useEffect(() => { api('jobs').then(setJobs, () => {}); api('backups').then(setBackups, () => {}); }, []);
  return (
    <Screen>
      <header className={cn('grid gap-8 overflow-clip border-b px-6', wide ? 'min-h-0 flex-[1.3_1_0%] grid-cols-[minmax(0,1.15fr)_minmax(24rem,1fr)] items-center py-4' : 'py-8')}>
        <div className="grid gap-5">
          <h1 className="display enter text-[clamp(2.6rem,min(4.4vw,8.4vh),6rem)]">MongoDB<br />with <span className="text-to">MongoMan</span></h1>
          <p className="min-h-[2lh] max-w-[60ch] text-lg text-muted-foreground">{tool ? PAGE[tool].text : 'Look through your data, move it between servers, keep backups, and bring files in or out. Everything runs on this computer.'}</p>
          <div className="flex flex-wrap gap-3"><Button onClick={() => go('explore')}>Explore your data</Button><Button variant="outline" onClick={() => go('move')}>Move a database</Button></div>
        </div>
        <Launcher rings={wide} onPoint={setTool} />
      </header>
      <Panes cols="1fr 1fr 1fr"><Servers /><Backups backups={backups} /><Moves jobs={jobs} /></Panes>
    </Screen>
  );
}
