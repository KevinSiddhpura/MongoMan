import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check } from 'lucide-react';
import { cn } from 'cn';
import { AUTHOR } from '@/lib/author';
import { plural } from '@/lib/format';
import { api, checkUpdate, loadUpdate, opens, openUpdate, set, showError, tell, useApp } from '@/lib/store';
import { Act, ErrorNote, Note, Row, Section } from '@/components/common/bits';
import { Setting, SwitchSetting } from '@/components/common/setting';
import { Dots } from '@/components/common/pixels';
import { Meter } from '@/components/tasks/progress-tree';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const send = (name, body = {}) => async () => { set({ update: await api(`update/${name}`, body) }); loadUpdate(); };
const Page = ({ href, children, size }) => <Button asChild size={size} variant="outline"><a href={href} target="_blank" rel="noreferrer" aria-label={`${children}, ${opens()}`}>{children}<ArrowUpRight aria-hidden="true" /></a></Button>;
const Releases = ({ size }) => <Page size={size} href={`${AUTHOR.project}/releases`}>All releases on GitHub</Page>;
const News = ({ items }) => <ul className="grid list-disc gap-2 pl-5 marker:text-muted-foreground">{items.map((t) => <li key={t} className="wrap-anywhere">{t}</li>)}</ul>;
const day = (date) => new Date(`${date}T12:00`).toLocaleDateString(undefined, { dateStyle: 'medium' });

const PHASE = { downloading: 'Downloading', verifying: 'Verifying', waiting: 'Waiting to install', ready: 'Ready to install', restarting: 'Installing' };
const CHECKS = ['The download is exactly the file on GitHub', 'Nothing is missing or added, and it runs on this computer', 'Every file is saved correctly on your disk'];
/** An update that's on its way, in the window and under the top bar. */
function Progress({ update: { work, latest } }) {
  const { desktop } = useApp();
  const name = `${PHASE[work.phase]} version ${latest?.version ?? ''}`;
  return (
    <Note title={name} detail={{ downloading: `${work.percent == null ? '' : `${work.percent}%. `}You can go on working.`, verifying: 'Making sure it\'s complete and safe to install. You can go on working.', ready: `Everything checks out. MongoMan restarts in ${plural(work.seconds ?? 0, 'second')}.`, waiting: `It's downloaded and verified. It's installed as soon as ${work.waitingFor ?? 'everything'} is finished.`, restarting: 'MongoMan comes back by itself in a few seconds.' + (desktop ? '' : ' Leave its window open.') }[work.phase]}>
      {work.phase === 'downloading' && work.percent != null && <Meter value={work.percent} label={name} className="mt-2 w-full max-w-md" />}
      {work.phase === 'verifying' && <ul className="mt-2 grid gap-2 text-foreground">{CHECKS.map((c, i) => <li key={c} className={cn('flex items-center gap-3', i > work.checked && 'text-muted-foreground')}><span className="grid w-6 shrink-0 place-items-center">{i < work.checked ? <Check className="size-4 text-good" aria-label="Done" /> : i === work.checked ? <Dots /> : <span aria-hidden="true" className="size-1.5 bg-input" />}</span>{c}</li>)}</ul>}
      {work.phase !== 'restarting' && <Row className="mt-2"><Act size="sm" variant="outline" onAct={send('cancel')} onError={showError}>Cancel the update</Act></Row>}
    </Note>
  );
}

/** Under the top bar on every page: an update that's on its way, and one that didn't work. */
export function UpdateBar() {
  const { update } = useApp();
  if (!update) return null;
  const { work, error, result, version } = update;
  const close = <Row className="mt-2"><Act size="sm" variant="outline" onAct={send('seen')} onError={showError}>Close</Act></Row>;
  const note = work ? <Progress update={update} />
    : error ? <Note kind="bad" title={error.title} detail={error.detail} fix={error.fix}>{close}</Note>
      : result && !result.ok && <Note kind="warn" title={`The update didn't work, so you still have version ${version}`} detail={`${result.reason} Nothing was lost.`}>{close}</Note>;
  return note && <div className="border-b px-6 py-4">{note}</div>;
}

/** Whether a window may open by itself now, without covering another one or catching what somebody types. */
const undisturbed = () => !document.querySelector('[data-state=open]:is([role=dialog], [role=alertdialog], [role=menu], [role=listbox])') && !document.activeElement?.matches('input, textarea, select, [contenteditable]');

/** What has to finish first, and when that is. */
function Busy({ busy }) {
  const { job } = useApp();
  const live = busy === 'a move' && job?.status === 'syncing';
  return <Note kind="warn" title={live ? 'A move is being kept in sync' : `Still running: ${busy}`} detail={live ? 'That goes on until you finish or pause the move. MongoMan waits for that, and only then updates.' : 'MongoMan lets it finish first, and then updates by itself.'} />;
}

/** Offers a new version, now or later. Opens by itself once for each version. */
export function UpdateDialog() {
  const { update, updateOpen, newsOpen } = useApp();
  const [error, setError] = useState(null);
  const { latest, later, work, version, canInstall, busy } = update ?? {};
  const closed = useRef(null); // An answer from just before closing it must not open it again.
  const offer = latest && !later && !work && !update.error && !update.result && closed.current !== latest.version;
  // Asked again with every look at the update, so a window that was in the way only delays it.
  useEffect(() => { if (offer && !updateOpen && !newsOpen && undisturbed()) openUpdate(); }, [update]);
  useEffect(() => { if (updateOpen) setError(null); }, [updateOpen]);
  const close = () => {
    closed.current = latest?.version;
    set({ updateOpen: false });
    if (offer) send('later')().catch(showError);
  };
  return (
    <Dialog open={Boolean(updateOpen && latest)} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent calm className="max-w-xl">
        {latest && <>
          <DialogHeader><DialogTitle>Version {latest.version} is ready</DialogTitle><DialogDescription>You have {version}. {canInstall ? 'MongoMan closes for a few seconds and comes back by itself. Your data and backups stay as they are, but you\'ll have to connect to your servers again.' : 'This copy can\'t update itself, because somebody develops in it or it wasn\'t started with windows.cmd or linux.command.'}</DialogDescription></DialogHeader>
          {latest.news.length > 0 && <div className="grid gap-3"><h3 className="font-semibold">What's new</h3><News items={latest.news} /></div>}
          {work ? <Progress update={update} /> : <><ErrorNote error={error ?? update.error} />{busy && canInstall && <Busy busy={busy} />}</>}
          <Row className="justify-between">
            <Row>{!work && (canInstall ? <Act busy="Starting…" onAct={send('start')} onError={setError}>{busy ? 'Update when it\'s finished' : 'Update now'}</Act> : <Page href={latest.page}>Get it on GitHub</Page>)}<Button variant="outline" onClick={close}>{work ? 'Hide this' : 'Later'}</Button></Row>
            <Releases />
          </Row>
        </>}
      </DialogContent>
    </Dialog>
  );
}

/** What's new in this version and the ones before. Opens by itself once after an update. */
export function NewsDialog() {
  const { update, newsOpen, updateOpen } = useApp();
  const [news, setNews] = useState(null);
  const [error, setError] = useState(null);
  const closed = useRef(false);
  const updated = update?.result?.ok === true && !closed.current;
  useEffect(() => { if (updated && !newsOpen && !updateOpen && undisturbed()) set({ newsOpen: true }); }, [update]);
  useEffect(() => { if (newsOpen && !news) { setError(null); api('news').then(setNews, setError); } }, [newsOpen]);
  const close = () => {
    closed.current ||= updated;
    set({ newsOpen: false });
    if (updated) send('seen')().catch(showError);
  };
  const [now, ...before] = news ?? [];
  return (
    <Dialog open={newsOpen} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent calm className="max-w-xl">
        <DialogHeader><DialogTitle>What's new in {update?.version ?? 'MongoMan'}</DialogTitle><DialogDescription>{updated ? 'MongoMan was updated. Your saved connections, backups and settings are as they were.' : now && `Released ${day(now.date)}`}</DialogDescription></DialogHeader>
        <ErrorNote error={error} />
        {now && <News items={now.items} />}
        {before.length > 0 && <Accordion type="multiple" className="border-y">{before.map((n) => <AccordionItem key={n.version} value={n.version}><AccordionTrigger>Version {n.version}, {day(n.date)}</AccordionTrigger><AccordionContent><News items={n.items} /></AccordionContent></AccordionItem>)}</Accordion>}
        <Row className="justify-between"><Button onClick={close}>Close</Button><Releases /></Row>
      </DialogContent>
    </Dialog>
  );
}

/** On the Settings page: which version this is, and whether to look for new ones. */
export function Updates() {
  const { update } = useApp();
  const [error, setError] = useState(null);
  if (!update) return null;
  const { version, latest, on, checkedAt, work } = update;
  const look = async () => { setError(null); await checkUpdate(); };
  return (
    <Section title="Updates" meta={`Version ${version}`} className="gap-0 py-2">
      {error && <div className="py-5"><ErrorNote error={error} /></div>}
      {latest && !work && <Setting title={<p className="font-medium">Version {latest.version} is ready</p>} text="Nothing is installed until you say so."><Button size="sm" onClick={openUpdate}>See the update</Button></Setting>}
      <SwitchSetting title="Check for updates once a day" text="MongoMan asks GitHub which version is the newest. It sends nothing about you, your servers or your data, and installs nothing until you press Update now." checked={on} onChange={(v) => send('turn', { on: v })().catch(showError)} />
      <Setting title={<p className="font-medium">Look for a new version now</p>} text={checkedAt ? `Last checked ${new Date(checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not checked yet'}><Act variant="outline" size="sm" busy="Checking…" disabled={Boolean(work)} onAct={look} onError={setError}>Check for updates</Act></Setting>
      <Setting title={<p className="font-medium">What changed in each version</p>}><Row><Button size="sm" variant="outline" onClick={() => set({ newsOpen: true })}>What's new</Button><Releases size="sm" /></Row></Setting>
    </Section>
  );
}

/** On the Settings page: starting together with the computer, and what closing the window does. */
export function StartUp() {
  const { desktop, notifies } = useApp();
  const [login, setLogin] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api('login').then(setLogin, () => {}); }, []);
  if (!login?.can && !desktop) return null;
  const turn = async (on) => { setError(null); try { setLogin(await api('login', { on })); tell(on ? 'MongoMan starts when you sign in' : 'MongoMan no longer starts by itself'); } catch (e) { setError(e); } };
  const stay = async (tray) => { setError(null); try { set({ desktop: await api('desktop', { tray }) }); tell(tray ? 'MongoMan keeps running when you close the window' : 'Closing the window quits MongoMan'); } catch (e) { setError(e); } };
  return (
    <Section title={desktop ? 'Starting and closing' : 'Starting up'} className="gap-0 py-2">
      {error && <div className="py-5"><ErrorNote error={error} /></div>}
      {login?.can && <SwitchSetting title="Start MongoMan when I sign in to this computer" checked={login.on} onChange={turn} text={<>{desktop ? 'It starts without a window, so automatic backups run on time. To see it, click its icon next to the clock.' : 'It starts without a window and without opening your browser, so automatic backups run on time. To see it, start MongoMan the usual way. To close it, use the power button at the top.'}{login.other && ' A MongoMan in another folder starts now. Turning this on starts this one instead.'}</>} />}
      {desktop && <SwitchSetting title="Keep running when I close the window" checked={desktop.tray} onChange={stay} text="MongoMan stays next to the clock, so moves, live sync and automatic backups go on. Click its icon to open it again. When this is off, closing the window quits MongoMan, and it only asks first if something is still running." />}
      {desktop && !notifies && <Setting title={<p className="font-medium">Notifications before the window was opened</p>} text="This MongoMan.exe is an older one. It only tells you about a failed backup once you've opened the window. The full download from GitHub fixes that: quit MongoMan, then unzip it over this folder. Your data and backups stay."><Releases size="sm" /></Setting>}
    </Section>
  );
}
