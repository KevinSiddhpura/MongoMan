import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { api, checkUpdate, loadUpdate, opens, set, showError, tell, useApp } from '@/lib/store';
import { Act, Note, Row, Section } from '@/components/common/bits';
import { Meter } from '@/components/tasks/progress-tree';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

const send = (name, body = {}) => async () => { set({ update: await api(`update/${name}`, body) }); loadUpdate(); };
const Page = ({ href, children }) => <Button asChild size="sm" variant="outline"><a href={href} target="_blank" rel="noreferrer" aria-label={`${children}, ${opens()}`}>{children}<ArrowUpRight aria-hidden="true" /></a></Button>;

/** Offers the new version. A copy that can't update itself gets a link instead. */
function Ready({ update: { latest, version, canInstall }, onLater }) {
  return (
    <Note title={`Version ${latest.version} is ready`} detail={canInstall ? `You have ${version}. MongoMan closes for a few seconds and comes back by itself. Your data and backups stay as they are, but you'll have to connect to your servers again.` : `You have ${version}. This copy can't update itself, because somebody develops in it or it wasn't started with windows.cmd or linux.command.`}>
      <Row className="mt-2">{canInstall && <Act size="sm" busy="Starting…" onAct={send('start')} onError={showError}>Update now</Act>}<Page href={latest.page}>{canInstall ? 'What\'s new' : 'Get it on GitHub'}</Page>{onLater && <Button size="sm" variant="link" onClick={onLater}>Later</Button>}</Row>
    </Note>
  );
}

const PHASE = { downloading: 'Downloading', waiting: 'Waiting to install', restarting: 'Installing' };
/** Under the top bar: an update that's on its way on every page, and one that's ready on the home screen. */
export function UpdateBar() {
  const { update, updateLater, route, desktop } = useApp();
  if (!update) return null;
  const { work, error, result, latest, version } = update;
  let note = null;
  if (work) {
    const name = `${PHASE[work.phase]} version ${latest?.version ?? ''}`;
    note = <Note title={name} detail={{ downloading: 'You can go on working.', waiting: `It's downloaded and checked. It's installed as soon as ${work.waitingFor ?? 'everything'} is finished.`, restarting: 'MongoMan comes back by itself in a few seconds.' + (desktop ? '' : ' Leave its window open.') }[work.phase]}>
      {work.phase === 'downloading' && work.percent != null && <Meter value={work.percent} label={name} className="mt-2 w-full max-w-md" />}
      {work.phase !== 'restarting' && <Row className="mt-2"><Act size="sm" variant="outline" onAct={send('cancel')} onError={showError}>Cancel the update</Act></Row>}
    </Note>;
  } else if (error || result) {
    const close = <Row className="mt-2"><Act size="sm" variant="outline" onAct={send('seen')} onError={showError}>Close</Act></Row>;
    note = error ? <Note kind="bad" title={error.title} detail={error.detail} fix={error.fix}>{close}</Note>
      : result.ok ? <Note kind="good" title={`MongoMan is now version ${version}`} detail="Your saved connections, backups and settings are as they were.">{close}</Note>
        : <Note kind="warn" title={`The update didn't work, so you still have version ${version}`} detail={`${result.reason} Nothing was lost.`}>{close}</Note>;
  } else if (latest && route === 'home' && updateLater !== latest.version) note = <Ready update={update} onLater={() => set({ updateLater: latest.version })} />;
  return note && <div className="border-b px-10 py-6">{note}</div>;
}

/** On the Help page: which version this is, and whether to look for new ones. */
export function Updates() {
  const { update } = useApp();
  const [error, setError] = useState(null);
  if (!update) return null;
  const { version, latest, on, checkedAt, work } = update;
  const look = async () => { setError(null); await checkUpdate(); };
  return (
    <Section title="Updates" meta={`Version ${version}`}>
      {error && <Note kind="bad" title={error.title} detail={error.detail} fix={error.fix} />}
      {latest && !work && <Ready update={update} />}
      <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
        <label className="flex max-w-[65ch] items-start gap-4"><Switch className="mt-1" checked={on} onCheckedChange={(v) => send('turn', { on: v })().catch(showError)} aria-describedby="update-about" />
          <span><span className="block font-medium">Check for updates once a day</span><span id="update-about" className="block text-sm text-muted-foreground">MongoMan asks GitHub which version is the newest. It sends nothing about you, your servers or your data, and installs nothing until you press Update now.</span></span></label>
        <div className="flex flex-wrap items-center gap-4"><p className="text-sm text-muted-foreground">{checkedAt ? `Last checked ${new Date(checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not checked yet'}</p>
          <Act variant="outline" size="sm" busy="Checking…" disabled={Boolean(work)} onAct={look} onError={setError}>Check for updates</Act></div>
      </div>
    </Section>
  );
}

/** On the Help page: starting together with the computer, and what closing the window does. */
export function StartUp() {
  const { desktop } = useApp();
  const [login, setLogin] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api('login').then(setLogin, () => {}); }, []);
  if (!login?.can && !desktop) return null;
  const turn = async (on) => { setError(null); try { setLogin(await api('login', { on })); tell(on ? 'MongoMan starts when you sign in' : 'MongoMan no longer starts by itself'); } catch (e) { setError(e); } };
  const stay = async (tray) => { setError(null); try { set({ desktop: await api('desktop', { tray }) }); tell(tray ? 'MongoMan keeps running when you close the window' : 'Closing the window quits MongoMan'); } catch (e) { setError(e); } };
  return (
    <Section title={desktop ? 'Starting and closing' : 'Starting up'}>
      {error && <Note kind="bad" title={error.title} detail={error.detail} fix={error.fix} />}
      {login?.can && <label className="flex max-w-[65ch] items-start gap-4"><Switch className="mt-1" checked={login.on} onCheckedChange={turn} aria-describedby="login-about" />
        <span><span className="block font-medium">Start MongoMan when I sign in to this computer</span><span id="login-about" className="block text-sm text-muted-foreground">{desktop ? 'It starts without a window, so automatic backups run on time. To see it, click its icon next to the clock.' : 'It starts without a window and without opening your browser, so automatic backups run on time. To see it, start MongoMan the usual way. To close it, use the power button at the top.'}{login.other && ' A MongoMan in another folder starts now. Turning this on starts this one instead.'}</span></span></label>}
      {desktop && <label className="flex max-w-[65ch] items-start gap-4"><Switch className="mt-1" checked={desktop.tray} onCheckedChange={stay} aria-describedby="tray-about" />
        <span><span className="block font-medium">Keep running when I close the window</span><span id="tray-about" className="block text-sm text-muted-foreground">MongoMan stays next to the clock, so moves, live sync and automatic backups go on. Click its icon to open it again. When this is off, closing the window quits MongoMan, and it only asks first if something is still running.</span></span></label>}
    </Section>
  );
}
