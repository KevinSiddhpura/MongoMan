import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { api, get, go, set, showError, useApp } from '@/lib/store';
import { plural, SERVER, size } from '@/lib/format';
import { BADGE, PAGE, TINT } from '@/lib/pages';
import { Chip, Note, Section, Todo, useWide } from '@/components/common/bits';
import { Pixels, usePixels } from '@/components/common/pixels';
import { savedPercent, useSchedules, when } from '@/components/tasks/schedules';
import { freeSide, SavedList } from '@/components/connections/saved';
import { AddConnection } from '@/components/connections/server';
import { Button } from '@/components/ui/button';
import { openPast } from './history';

const TOOLS = [['explore', 'Look inside'], ['health', 'Look inside'], ['move', 'Another server'], ['people', 'Another server'], ['compare', 'Another server'], ['backup', 'Keep it safe'], ['restore', 'Keep it safe'], ['import', 'Files in'], ['export', 'Files out']];
const JOBS = [
  ['Find a customer, an order or anything else', 'Pick a field and a value, and save the searches you use often.', 'explore'],
  ['Put a spreadsheet into MongoDB', 'Excel or CSV. Pick the sheet, then check the columns.', 'import'],
  ['Move from this computer to Atlas', 'Or the other way round, or between any two servers.', 'move'],
  ['Let my app log in to the new server', 'Copy its user, with the same password.', 'people'],
  ['Open my data in Excel', 'Export a collection as CSV.', 'export'],
  ['Make a copy before I change something', 'One file you can restore later.', 'backup'],
  ['Back up every night by itself', 'Set it once, and old ones can tidy themselves up.', 'backup'],
  ['Know what MongoMan can\'t do', 'Limits and common questions.', 'help'],
  ['Fix the same mistake in many documents', 'Search for them, then see the change before you make it.', 'explore'],
  ['Stop bad data from being saved', 'Set rules for a collection, and see which documents break them.', 'explore'],
  ['Get back what I had before', 'Restore a backup under another name and compare.', 'restore'],
  ['See what changed between two databases', 'Down to single documents, on one server or on two.', 'compare'],
  ['Find out why everything is slow', 'See how busy the server is, and which searches take long.', 'health'],
  ['Hear about it when a server is in trouble', 'MongoMan can watch your saved servers and keep a week of figures.', 'health'],
  ['Make the text bigger or calm the movement', 'Size, contrast, font and more.', 'settings'],
];

/** One tool: its picture, its tile, and what it's for. Pointing at it plays the picture. */
function Card({ id, group }) {
  const app = PAGE[id];
  const [run, replay] = usePixels();
  return (
    <a href={`#/${id}`} onPointerEnter={replay} onFocus={replay} className="group flex flex-col bg-background no-underline transition-colors hover:bg-raised focus-visible:z-10">
      <span className="grid justify-items-center border-b bg-sunken px-10 pt-7 pb-10"><Pixels kind={id} run={run} /></span>
      <span className="flex flex-1 flex-col gap-4 px-10 pb-7">
        <span className="flex items-end justify-between gap-4"><span aria-hidden="true" className={`tile -mt-8 size-16 ${BADGE[app.color]}`}><app.Icon className="size-8" strokeWidth={1.75} /></span><span className="caps pt-3 text-right text-muted-foreground">{group}</span></span>
        <span className="display text-3xl">{app.name} <span className={TINT[app.color]}>{app.to}</span></span>
        <span className="text-muted-foreground">{app.text}</span>
        <span className="mt-auto flex flex-wrap gap-2 pt-1">{app.chips.map((c) => <Chip key={c}>{c}</Chip>)}</span>
      </span>
    </a>
  );
}

const RINGS = [[240, 130, 'from', 0.14, 110], [240, 320, 'teal', 0.1, 110], [310, 190, 'to', 0.16, 150], [310, 20, 'violet', 0.12, 150], [380, 300, 'rose', 0.12, 200], [380, 150, 'good', 0.1, 200]];
/** Documents going round the tools, drawn as rings of little squares. Decoration only. */
const Rings = () => (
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
);

/** Every tool, one click away. */
const Launcher = ({ rings }) => (
  <nav aria-label="Tools" className="relative isolate grid place-items-center py-4">
    {rings && <Rings />}
    <ul className="grid grid-cols-3 gap-x-6 gap-y-5">{TOOLS.map(([id]) => {
      const { Icon, name, to, color } = PAGE[id];
      return <li key={id}><a href={`#/${id}`} aria-label={`${name} ${to}`} className="group grid w-24 justify-items-center gap-2 text-center text-sm no-underline"><span aria-hidden="true" className={`tile size-20 transition-transform duration-200 group-hover:-translate-y-1 ${BADGE[color]}`}><Icon className="size-9" strokeWidth={1.75} /></span><span className="font-medium text-muted-foreground transition-colors group-hover:text-foreground">{name}</span></a></li>;
    })}</ul>
  </nav>
);

const Panel = ({ title, link, to, children }) => (
  <section aria-label={title} className="grid content-start gap-4 bg-background py-7 px-10">
    <div className="flex items-baseline justify-between gap-3"><h3 className="font-semibold">{title}</h3>{link && <a href={`#/${to}`} className="text-sm underline underline-offset-4">{link}</a>}</div>
    {children}
  </section>
);
const Line = ({ title, text, children }) => <li className="flex items-center justify-between gap-3 border-t py-3 first:border-t-0 first:pt-0 last:pb-0"><span className="min-w-0"><span className="block font-medium break-words">{title}</span><span className="block text-sm text-muted-foreground">{text}</span></span>{children}</li>;
const day = (at) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const ENDED = { copied: 'Finished', failed: 'Stopped with an error', paused: 'Paused' };

/** What's connected, saved and done so far. */
function Glance({ jobs, backups }) {
  const { source, target, side } = useApp();
  const [schedules] = useSchedules();
  const failed = schedules?.find((s) => s.on && s.last && !s.last.ok);
  const next = schedules?.find((s) => s.running) ?? schedules?.filter((s) => s.on).sort((a, b) => a.next - b.next)[0];
  const servers = [['source', source], ['target', target]].filter(([, s]) => s);
  return (
    <Section title="At a glance" bare>
      <div className="cells border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 20rem), 1fr))' }}>
        <Panel title="Connected now" link={servers.length ? 'Manage' : null} to="connections">
          {servers.length ? <ul>{servers.map(([s, info]) => <Line key={s} title={info.label} text={`${SERVER[info.type]}, MongoDB ${info.version}`}><Button size="sm" variant="outline" aria-label={`Explore ${info.label}`} onClick={() => { set({ side: { ...side, explore: s } }); go('explore'); }}>Explore</Button></Line>)}</ul>
            : <><p className="text-muted-foreground">No server yet. You can be connected to two at once, and switch between them.</p><div><AddConnection size="sm" variant="outline" to={freeSide}>Connect to a server</AddConnection></div></>}
        </Panel>
        <Panel title="Latest backups" link={backups?.length ? 'All backups' : null} to="backup">
          {backups?.length ? <ul>{backups.slice(0, 3).map((b) => <Line key={b.file} title={b.name.replace(/ \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d.*$/, '')} text={`${day(b.at)}, ${size(b.size)}`}><Button size="sm" variant="outline" aria-label={`Restore ${b.name}`} onClick={() => { set({ restoreFile: b.file }); go('restore'); }}>Restore</Button></Line>)}</ul>
            : backups && <><p className="text-muted-foreground">None yet. It takes one click, and gives you something to go back to.</p><div><Button size="sm" variant="outline" onClick={() => go('backup')}>Make a backup</Button></div></>}
          {failed ? <Note kind="warn" title={`The automatic backup of ${failed.name} didn't work`} detail={failed.last.problem.title}><Button size="sm" variant="outline" onClick={() => go('backup')}>Take a look</Button></Note>
            : next && <p className="border-t pt-3 text-sm text-muted-foreground">{next.running ? `Saving ${next.name} now${savedPercent(next.running) == null ? '' : `, ${savedPercent(next.running)}%`}` : `Next automatic backup: ${next.name}, ${when(Math.max(next.next, Date.now()))}`}</p>}
        </Panel>
        <Panel title="Recent moves" link={jobs?.length ? 'All moves' : null} to="history">
          {jobs?.length ? <ul>{jobs.slice(0, 3).map((j) => <Line key={j.id} title={`${j.source} to ${j.target}`} text={`${day(j.createdAt)}. ${ENDED[j.status] ?? 'Running'}${j.verified === true ? ', verified' : j.verified === false ? ', differences found' : ''}`} />)}</ul>
            : jobs && <><p className="text-muted-foreground">None yet. Every move is kept here with its report, and a paused one can be picked up again.</p><div><Button size="sm" variant="outline" onClick={() => go('move')}>Move a database</Button></div></>}
        </Panel>
      </div>
    </Section>
  );
}

export function Home() {
  const { job, saved } = useApp();
  const wide = useWide(70);
  const [jobs, setJobs] = useState(null);
  const [backups, setBackups] = useState(null);
  useEffect(() => { api('jobs').then(setJobs, () => {}); api('backups').then(setBackups, () => {}); }, []);
  const paused = jobs?.find((j) => j.canResume);
  return (
    <>
      <header className={wide ? 'grid grid-cols-[minmax(0,1.15fr)_minmax(24rem,1fr)] items-center gap-8 overflow-clip border-b px-10 py-14' : 'grid gap-10 overflow-clip border-b px-10 py-12'}>
        <div className="grid gap-7">
          <h1 className="display enter max-w-[12ch] text-[clamp(2.6rem,4.5vw,6rem)]">MongoDB, without the <span className="text-to">command line</span>.</h1>
          <p className="max-w-[48ch] text-lg text-muted-foreground">Look through your data, move it between servers, keep backups, and bring files in or out. Everything runs on this computer.</p>
          <div className="flex flex-wrap gap-3"><Button onClick={() => go('explore')}>Explore your data</Button><Button variant="outline" onClick={() => go('move')}>Move a database</Button></div>
        </div>
        <Launcher rings={wide} />
      </header>
      {saved.length ? <Section title="Saved connections" short="Connections" meta={<a href="#/connections" className="hover:text-foreground">Manage them</a>}>
        <SavedList className="grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))]" action="Open" side={freeSide} onOpen={(side) => { set({ side: { ...get().side, explore: side } }); go('explore'); }} /></Section>
        : <Section title="Getting started"><Todo items={['Connect to a server. It can be on this computer, somewhere else, or in Atlas.', 'Give it a name, and next time it\'s one click away, right here.', 'Look around first. Nothing changes unless you allow it.']} /></Section>}
      {paused && !job && <div className="border-b py-6 px-10"><Note title="You have an unfinished move" detail={`${paused.source} to ${paused.target}, ${plural(paused.documents, 'document')} copied so far.`}><Button size="sm" onClick={() => openPast(paused.id).catch(showError)}>Carry on</Button></Note></div>}
      <Glance jobs={jobs} backups={backups} />
      <Section title="What it can do" short="Tools" bare><div className="cells border-b" style={{ gridTemplateColumns: wide ? 'repeat(3, minmax(0, 1fr))' : 'minmax(0, 1fr)' }}>{TOOLS.map(([id, group]) => <Card key={id} id={id} group={group} />)}</div></Section>
      <Section title="I want to…" bare>
        <ul className="cells border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 28rem), 1fr))' }}>{JOBS.map(([title, text, to]) => (
          <li key={title} className="grid bg-background"><a href={`#/${to}`} className="group flex items-center justify-between gap-4 py-4 no-underline transition-colors hover:bg-raised focus-visible:z-10 px-10"><span><span className="block font-medium">{title}</span><span className="block text-sm text-muted-foreground">{text}</span></span><ArrowRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" /></a></li>))}</ul>
      </Section>
      <Section title="Good to know" bare>
        <div className="cells" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 16rem), 1fr))' }}>
          {[['Your data stays yours', 'The app only talks to the servers you connect, and asks GitHub once a day if there\'s a new version. Nothing about you or your data is sent. You can turn that off in Settings.'], ['Passwords stay locked', 'They\'re only remembered if you say so, encrypted so that only your sign-in on this computer opens them.'], ['Hard to break things', 'Exploring is read-only until you allow changes, and importing or restoring never replaces what\'s there.'], ['Made to be comfortable', 'Change the text size, contrast, font and movement under Settings.']].map(([t, d]) => <div key={t} className="grid content-start gap-2 bg-background py-7 px-10"><h3 className="font-semibold">{t}</h3><p className="text-muted-foreground">{d}</p></div>)}
        </div>
        <p className="border-t py-6 px-10"><a href="#/help" className="inline-flex items-center gap-1 underline underline-offset-4">Questions? Most answers are in Help<ArrowUpRight className="size-4" aria-hidden="true" /></a></p>
      </Section>
    </>
  );
}
