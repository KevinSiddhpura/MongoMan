import { useEffect, useState } from 'react';
import { ArrowLeftRight, Check } from 'lucide-react';
import { ACTIVE, api, ask, get, go, goStep, jobProgress, poll, resume, set, showError, startOver, TITLES, useApp } from '@/lib/store';
import { duration, ns, num, plural, sum } from '@/lib/format';
import { Act, Bar, Choices, ErrorNote, Field, Figures, Intro, Note, ReportLinks, Row, Section, Tag, Todo, useWide } from '@/components/common/bits';
import { Collections } from '@/components/common/collections';
import { SortHead, useSort } from '@/components/common/sort';
import { StepIndex } from '@/components/common/frame';
import { ServerCard } from '@/components/connections/server';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Comparing, Waiting, Working } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { copyRows, Meter, Now, ProgressTree, verifyPercent, verifyRows } from '@/components/tasks/progress-tree';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

const STEPS = [['connect', 'Connect'], ['check', 'Check'], ['choose', 'Choose'], ['copy', 'Copy'], ['verify', 'Verify']];
const Fold = ({ title, children, open }) => <Accordion type="single" collapsible defaultValue={open ? 'x' : undefined} className="border-y"><AccordionItem value="x"><AccordionTrigger>{title}</AccordionTrigger><AccordionContent className="grid gap-5 px-1 pt-1">{children}</AccordionContent></AccordionItem></Accordion>;

export function Move() {
  const app = useApp();
  const { step, job, source, target, items } = app;
  const wide = useWide(82);
  const both = !job && source && target;
  const allowed = { connect: !job, check: both, choose: both && items, copy: job, verify: job?.status === 'copied' };
  const shown = allowed[step] ? step : job ? 'copy' : 'connect';
  const Screen = { connect: Connect, check: CheckStep, choose: Choose, copy: Copy, verify: Verify }[shown];
  const index = <StepIndex steps={STEPS} step={shown} allowed={allowed} side={wide} />;
  return <div className={wide ? 'grid grid-cols-[minmax(0,1fr)_16rem]' : ''}>{!wide && index}<div key={shown} className={wide ? 'min-h-[calc(100vh-3rem)] border-r' : ''}><Screen /></div>{wide && index}</div>;
}

// ---------- 1. connect ----------
function Connect() {
  const { source, target, resumeId } = useApp();
  const ready = source && target;
  const [error, setError] = useState(null);
  return (
    <>
      <Intro title={resumeId ? 'Reconnect to carry on' : <>Move <span className="text-to">databases</span></>} art="move">{resumeId ? 'Connect to the same two servers as before. Saved connections are one click away.' : 'Connect the server you\'re moving from and the one you\'re moving to. Nothing is copied until you say so.'}</Intro>
      <Section n="01" title="Connect" bare><div className="cells border-b"><ServerCard side="source" /><ServerCard side="target" /></div></Section>
      {error && <div className="pb-6 px-10"><ErrorNote error={error} /></div>}
      <Bar>
        {resumeId ? <><Act disabled={!ready} busy="Resuming…" onError={setError} onAct={() => resume(resumeId)}>Resume the move</Act><Button variant="outline" onClick={() => set({ resumeId: null })}>Start a new move instead</Button></>
          : <Button disabled={!ready} onClick={() => goStep('check')}>{ready ? 'Next: check both servers' : 'Connect both to continue'}</Button>}
        {ready && !resumeId && <Act variant="outline" busy="Swapping…" onError={setError} onAct={async () => { const r = await api('swap', {}); set({ ...r, items: null, selected: new Set(), rename: {}, live: false, message: 'Sides swapped' }); }}><ArrowLeftRight aria-hidden="true" />Swap sides</Act>}
      </Bar>
    </>
  );
}

// ---------- 2. check ----------
function CheckList({ checks }) {
  const by = (l) => checks.filter((c) => c.level === l);
  return (
    <div className="grid gap-4">
      {[...by('block'), ...by('warn'), ...by('info')].map((c) => <Note key={c.title + c.detail} kind={c.level} title={c.title} detail={c.detail} fix={c.fix} />)}
      {by('ok').length > 0 && <ul className="grid gap-3">{by('ok').map((c) => <li key={c.title} className="flex gap-3"><Check className="mt-1 size-4 shrink-0 text-good" aria-hidden="true" /><span>{c.title}{c.detail && <span className="text-muted-foreground">. {c.detail}</span>}</span></li>)}</ul>}
    </div>
  );
}
function CheckStep() {
  const [state, setState] = useState({});
  const run = () => {
    setState({});
    Promise.all([api('plan', {}), api('inventory', { side: 'source' })]).then(([{ checks }, items]) => {
      const app = get();
      set({ items, selected: app.selected.size ? app.selected : new Set(items.map(ns)), live: app.source.type === 'standalone' ? false : app.live });
      setState({ checks, items });
    }, (error) => setState({ error }));
  };
  useEffect(run, []);
  const { checks, items, error } = state;
  // A permission or name problem may only affect some databases, so those can still be left out next.
  const fatal = checks && (!get().target?.writable || checks.some((c) => /same server/.test(c.title)));
  return (
    <>
      <Intro title="Is everything ready?" art="connect">Problems show up here, before anything is copied.</Intro>
      <Section n="02" title="Check">
        {!checks && !error && <Waiting kind="check">Checking versions, permissions and names…</Waiting>}
        <ErrorNote error={error} />
        {checks && <CheckList checks={checks} />}
        {items?.length === 0 && <Note kind="warn" title="The source has no databases to copy" fix="Check that you connected to the right server, with a user that can see the data." />}
        {checks?.some((c) => c.level === 'block') && !fatal && <p>You can carry on if you leave out the databases that have a problem.</p>}
      </Section>
      <Bar><Button disabled={!checks || fatal || !items.length} onClick={() => goStep('choose')}>Next: choose what to copy</Button><Button variant="outline" onClick={run} disabled={!checks && !error}>Check again</Button><Button variant="outline" onClick={() => goStep('connect')}>Back</Button></Bar>
    </>
  );
}

// ---------- 3. choose ----------
function Speed() {
  const { job, speed } = useApp();
  return (
    <div className="grid gap-2"><Label htmlFor="speed" className="text-base">Speed limit</Label>
      <NativeSelect id="speed" className="min-w-64" value={job?.maxMBps ?? speed} onChange={(e) => { const v = Number(e.target.value); set({ speed: v, ...(job ? { job: { ...job, maxMBps: v } } : {}) }); if (job) api('speed', { maxMBps: v }).catch(showError); }}>
        {[[0, 'As fast as possible'], [50, '50 MB per second'], [10, '10 MB per second'], [2, '2 MB per second']].map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}
      </NativeSelect><p className="text-sm text-muted-foreground">Choose a lower speed if the source is busy serving your app.</p></div>
  );
}
const choices = () => { const { selected, rename, live, clash } = get(); return { items: [...selected], rename, live, clash }; };
function Choose() {
  const { items, selected, rename, live, clash, verifyAfter, source } = useApp();
  const canLive = source.type !== 'standalone';
  const [review, setReview] = useState(null);
  return (
    <>
      <Intro title="What do you want to copy?" art="move">Everything is selected to start with. Untick what you don't need.</Intro>
      <Section n="03" title="Choose"><Collections items={items} selected={selected} onSelected={(s) => set({ selected: s })} rename={rename} onRename={(r) => set({ rename: r })} /></Section>
      <Section title="How should it work?" className="gap-8">
        <Choices label="Is your app still using the source?" value={live ? 'live' : 'once'} onChange={(v) => set({ live: v === 'live' })} options={[
          { value: 'once', title: 'Copy once', text: 'Stop your app from saving data while the copy runs.' },
          { value: 'live', title: 'Copy and stay in sync', disabled: !canLive, text: canLive ? 'Your app keeps running. New changes are copied too, until you\'re ready to switch.' : 'Not available: the source is a standalone server. The Check step explains how to change that.' }]} />
        <Choices label="If a collection already exists on the target" value={clash} onChange={(v) => set({ clash: v })} options={[
          { value: 'skip', title: 'Skip it', text: 'Leave what\'s on the target exactly as it is.' },
          { value: 'replace', title: 'Replace it', text: 'Delete the target\'s version and copy again. You\'ll confirm the list first.' }]} />
        <Fold title="More options">
          <Choices label="After copying" value={verifyAfter || 'none'} onChange={(v) => set({ verifyAfter: v === 'none' ? '' : v })} options={[
            { value: 'full', title: 'Compare every document', text: 'The safest choice. Slower on large databases.' }, { value: 'quick', title: 'Quick check', text: 'Counts, indexes and a sample of documents.' }, { value: 'none', title: 'Don\'t check yet', text: 'You can start it yourself afterwards.' }]} />
          <Speed />
        </Fold>
      </Section>
      <Bar><Act disabled={!selected.size} busy="Checking…" onError={showError} onAct={async () => setReview(await api('plan', choices()))}>Review the move</Act><Button variant="outline" onClick={() => goStep('check')}>Back</Button></Bar>
      <Dialog open={Boolean(review)} onOpenChange={(o) => !o && setReview(null)}>{review && <Review {...review} close={() => setReview(null)} />}</Dialog>
    </>
  );
}
function Review({ checks, plan, close }) {
  const { source, target, live, speed, verifyAfter, side } = useApp();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(null);
  const of = (a) => plan.filter((p) => p.action === a);
  const replacing = of('replace');
  const stop = checks.some((c) => c.level === 'block') || plan.every((p) => p.action === 'skip') || (replacing.length > 0 && typed.trim().toLowerCase() !== 'replace');
  const names = (title, list) => list.length > 0 && <Fold title={title} open={list.length < 6}><ul className="grid gap-1">{list.map((p) => <li key={p.to} className="break-all">{p.db}.{p.name}{p.to !== `${p.db}.${p.name}` && ` becomes ${p.to}`}</li>)}</ul></Fold>;
  const problems = checks.filter((c) => ['block', 'warn'].includes(c.level) && !/on the target$/.test(c.title));
  return (
    <DialogContent>
      <DialogHeader><DialogTitle>Review the move</DialogTitle><DialogDescription>{live ? 'The target stays in sync until you finish.' : 'This is a one-time copy, so stop your app from saving data until it\'s done.'}</DialogDescription></DialogHeader>
      <div className="grid gap-3"><Row><Tag side="source">From</Tag><span className="break-all">{source.label}</span></Row><Row><Tag side="target">To</Tag><span className="break-all">{target.label}</span></Row></div>
      {names(`${plural(of('create').length, 'new collection')} to create`, of('create'))}
      {names(`${of('skip').length} already on the target, left alone`, of('skip'))}
      {problems.length > 0 && <CheckList checks={problems} />}
      {replacing.length > 0 && <Note kind="bad" title={`${plural(replacing.length, 'collection')} on the target will be deleted first`}>
        <ul>{replacing.map((p) => <li key={p.to} className="break-all">{p.to}</li>)}</ul><p>This can't be undone.</p>
        <Button size="sm" variant="outline" onClick={() => { set({ side: { ...side, backup: 'target' } }); go('backup'); }}>Back up the target first</Button>
        <Field label={'Type "replace" to confirm'} className="w-full text-foreground" value={typed} onChange={(e) => setTyped(e.target.value)} /></Note>}
      <ErrorNote error={error} />
      <Row className="justify-end"><Button variant="outline" onClick={close}>Go back</Button>
        <Act variant={replacing.length ? 'destructive' : 'default'} disabled={stop} busy="Starting…" onError={setError} onAct={async () => { const job = await api('start', { ...choices(), confirmReplace: replacing.map((p) => p.to), maxMBps: speed, verifyAfter }); set({ job }); goStep('copy'); }}>{replacing.length ? 'Delete those and start copying' : 'Start copying'}</Act></Row>
    </DialogContent>
  );
}

// ---------- 4. copy ----------
function Copy() {
  const { job, rate, desktop } = useApp();
  const p = jobProgress(job);
  const active = ACTIVE.includes(job.status);
  const copying = job.status === 'copying';
  const left = p.known && rate > 0 ? (p.total - p.copied) / rate : null;
  const [notify, setNotify] = useState('Notification' in window ? Notification.permission : 'granted');
  const act = (name) => async () => { await api(name, {}); await poll(); };
  const rows = copyRows(job, active);
  const text = {
    copying: !desktop ? 'You can close this browser tab. The copy keeps going as long as the MongoMan window stays open.' : desktop.tray ? 'You can close this window. The copy keeps going, and the icon next to the clock brings the window back.' : 'You can go on working. If you close the window, MongoMan asks whether to keep copying.', indexing: 'All documents are copied. Large indexes can take a while.', paused: 'Your progress is saved. Resume whenever you like.',
    copied: job.verifyAfter ? 'Next, see whether both sides match.' : 'Next, make sure both sides match.', finishing: 'This usually takes up to 15 seconds.', syncing: 'There\'s no rush. It stays in sync for as long as MongoMan is open.',
  }[job.status];
  return (
    <>
      <Intro title={TITLES[job.status]} art={<Working kind="move" percent={p.percent} running={active} streaming={job.status === 'syncing' || job.status === 'finishing'} />}>{text}</Intro>
      <Section n="04" title="Copy" meta={`${p.percent}%`}>
        <Row className="justify-between gap-x-8"><Row className="min-w-0"><Tag side="source">From</Tag><span className="break-all">{job.source.label}</span></Row><Row className="min-w-0"><Tag side="target">To</Tag><span className="break-all">{job.target.label}</span></Row></Row>
        <Meter value={p.percent} label="Copy progress" className="h-8" />
        <ErrorNote error={job.error} />
        {job.status === 'syncing' && <div className="grid gap-5 border border-to p-6"><h3 className="display text-2xl">Ready to switch over?</h3>
          <Todo items={['Stop your app, so nothing new is saved to the source.', 'Press "Finish the move". The last changes are copied and confirmed.', 'Point your app at the new server and start it again.']} />
          <div><Button onClick={() => ask('Is your app stopped?', 'Anything saved to the source after this won\'t reach the target.', 'Yes, finish the move', act('finish'))}>Finish the move</Button></div></div>}
        <Figures items={[['Documents copied', num(p.copied)], copying && ['Documents per second', rate ? num(Math.round(rate)) : '–'], copying && left != null && ['Time left', duration(left)], job.live && ['Live changes copied', num(job.changesApplied)]]} />
        {active && !['syncing', 'finishing'].includes(job.status) && <Now rows={rows} />}
        <ProgressTree rows={rows} label="What is being copied" />
        {active && <Speed />}
        <Fold title="What happened so far"><ul className="grid gap-1 text-sm">{[...job.log].reverse().map((l, i) => <li key={job.log.length - i}><span className="tabular-nums text-muted-foreground">{new Date(l.at).toLocaleTimeString()}</span> {l.message}</li>)}</ul></Fold>
      </Section>
      <Bar>
        {job.status === 'copied' && <Button onClick={() => goStep('verify')}>Next: verify</Button>}
        {['paused', 'failed'].includes(job.status) && !job.error?.fatal && <Act busy="Resuming…" onError={showError} onAct={() => resume(job.id)}>Resume</Act>}
        {active && job.status !== 'pausing' && <Act variant="outline" onError={showError} onAct={act('pause')}>Pause</Act>}
        {active && notify === 'default' && <Button variant="outline" onClick={() => Notification.requestPermission().then(setNotify)}>Tell me when it's done</Button>}
        {!active && <Button variant="outline" onClick={startOver}>Start another move</Button>}
      </Bar>
    </>
  );
}

// ---------- 5. verify ----------
function Verify() {
  const { job, source, target } = useApp();
  const v = job.verify;
  const run = (mode) => async () => { await api('verify', { mode }); await poll(); };
  const running = v?.status === 'running';
  const rows = running ? verifyRows(v) : [];
  const percent = running ? verifyPercent(v) : 0;
  const seen = Math.floor(sum(rows, (x) => x.done));
  const r = v?.status === 'done' ? v.report : null;
  const bad = r?.results.filter((x) => x.problems.length) ?? [];
  // What needs a look comes first.
  const [results, sort] = useSort([...bad, ...(r?.results.filter((x) => !x.problems.length) ?? [])], { to: (x) => x.to, source: (x) => x.sourceCount, target: (x) => x.targetCount, problems: (x) => x.problems.length });
  const buttons = <Row><Act variant={r ? 'outline' : 'default'} onError={showError} onAct={run('full')}>Compare every document</Act><Act variant="outline" onError={showError} onAct={run('quick')}>Quick check</Act></Row>;
  return (
    <>
      <Intro title={running ? 'Comparing both sides' : r ? (r.ok ? 'Both sides match' : 'Some things don\'t match') : 'Make sure it all arrived'} art={<Comparing running={running} percent={r ? 100 : percent} wrong={r ? bad.length / r.results.length : 0} />}>
        {running ? `${num(seen)} of ${plural(Math.max(seen, sum(rows, (x) => x.total)), 'document')} compared, and ${rows.filter((x) => x.finished).length} of ${plural(rows.length, 'collection')} finished.` : !r && 'Comparing every document is the safest. The quick check compares counts, indexes and up to 1,000 documents per collection.'}
      </Intro>
      <Section n="05" title="Verify" meta={running ? `${percent}%` : r && plural(r.results.length, 'collection')}>
        {running && <><Meter value={percent} label="Comparing" className="h-8" /><Now rows={rows} /><ProgressTree rows={rows} label="What is being compared" /></>}
        {v?.status === 'failed' && <Note kind="bad" title="The comparison stopped" detail={v.error} fix="Check that both servers are running, then try again." />}
        {(!source || !target) && <Note title="Not connected" detail="Verifying needs both servers." />}
        {r && <>
          {r.ok ? <Note kind="good" title={r.mode === 'full' ? 'Every document, index and setting is the same' : 'Counts, indexes, settings and sampled documents are the same'} />
            : <Note kind="bad" title={`${plural(bad.length, 'collection')} with differences`} detail="If your app wrote to either side after the copy, some differences are expected." fix="Look at the list. To copy a collection again, start another move, select only that collection and choose Replace." />}
          {r.notCopied.length > 0 && <Note title="Also on the source, but not part of this move" detail={r.notCopied.join(', ')} />}
          <Table><TableHeader><TableRow><SortHead sort={sort} by="to">Collection</SortHead><SortHead sort={sort} by="source" right><Tag side="source">From</Tag></SortHead><SortHead sort={sort} by="target" right><Tag side="target">To</Tag></SortHead><SortHead sort={sort} by="problems">Result</SortHead></TableRow></TableHeader>
            <TableBody>{results.map((x) => <TableRow key={x.to}><TableCell className="break-all whitespace-normal">{x.to}</TableCell><TableCell className="text-right tabular-nums">{num(x.sourceCount)}</TableCell><TableCell className="text-right tabular-nums">{num(x.targetCount)}</TableCell>
              <TableCell className="whitespace-normal">{!x.problems.length ? <span className="flex items-center gap-2"><Check className="size-4 text-good" aria-hidden="true" />Match</span> : <div className="grid gap-2">{x.problems.map((t) => <span key={t}>{t}</span>)}{x.hint && <span className="text-sm text-muted-foreground">{x.hint}</span>}{x.examples.length > 0 && <Fold title="Show examples"><ul className="text-sm">{x.examples.map((e) => <li key={e.kind + e.id} className="break-all">{e.kind}: {e.id}</li>)}</ul></Fold>}</div>}</TableCell></TableRow>)}</TableBody></Table>
          <ReportLinks id={job.id} />
        </>}
        {!running && buttons}
      </Section>
      {r?.ok && <Section title="What to do next"><Todo items={['Put the new server\'s address in your app\'s settings and restart it.', <>Copy the logins your app uses, under <a href="#/people" className="underline underline-offset-4">Users and roles</a>.</>, 'Try the important parts of your app.', 'Keep the old server for a week or two before you remove it.']} /></Section>}
      {!running && <Bar><Button variant="outline" onClick={startOver}>Start another move</Button></Bar>}
    </>
  );
}
