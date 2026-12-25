import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { api, go, poll, set, showError, useApp } from '@/lib/store';
import { plural, size, sum } from '@/lib/format';
import { Act, Bar, ErrorNote, Intro, Note, Panes, Row, RowItem, RowList, Screen, Section, Segments } from '@/components/common/bits';
import { SaveTo } from '@/components/common/folder';
import { Schedules, useSchedules } from '@/components/tasks/schedules';
import { BackupDialog, LockFields, lockReady, noLock, startWork } from '@/components/tasks/lock';
import { ServerPicker } from '@/components/connections/picker';
import { Busy, TaskPanel } from '@/components/tasks/task';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { useInventory } from '@/lib/inventory';

const AWARE = <p className="max-w-[65ch] text-sm text-muted-foreground">If your app is saving data while the backup runs, collections are saved at slightly different moments. For an exact point in time, stop your app first. Without a password, anyone who gets the file can read your data, so keep it somewhere safe.</p>;
const TABS = [['now', 'Back up now'], ['auto', 'Automatic'], ['made', 'Your backups']];
const MINE = ['backup', 'check', 'unlock'];
export function Backup() {
  const app = useApp();
  const { task, folders, side, backupTab: tab = 'now' } = app;
  const from = side.backup;
  const { items, error } = useInventory(from);
  const [folder, setFolder] = useState('');
  const [lock, setLock] = useState(noLock);
  const [work, setWork] = useState(null);
  const showing = MINE.includes(task?.kind);
  const [made, setMade] = useState(null);
  const [schedules, setSchedules] = useSchedules();
  const latest = schedules?.map((s) => s.last?.at).join();
  useEffect(() => { if (!showing) api('backups').then(setMade, () => {}); }, [showing, latest]);
  if (showing) return <TaskPanel />;
  const busy = task?.status === 'running';
  const ready = !busy && lockReady(lock);
  const start = (db) => async () => { set({ task: await api('backup', { side: from, db, folder, password: lock.on ? lock.password : null }) }); setLock(noLock); await poll(); };
  const dbs = items && [...new Set(items.map((i) => i.db))].map((db) => ({ db, list: items.filter((i) => i.db === db) }));
  return (
    <Screen>
      <Intro title={<>Back up <span className="text-good">in one click</span></>} art="backup" action={<Segments label="What to show" value={tab} onChange={(backupTab) => set({ backupTab })} options={TABS} />}>Everything goes into one compressed file: documents, indexes, settings and views. Your server is only read.</Intro>
      {tab === 'now' && <><Panes cols={from ? '1fr 1fr' : '1fr'}>
        <Section title="Server and folder"><Busy /><ServerPicker side={from} onSide={(s) => set({ side: { ...side, backup: s } })} label="Which server do you want to back up?" />
          {from && <><SaveTo folder={folder} fallback={folders.backup} onPick={setFolder} /><LockFields value={lock} onChange={setLock} /></>}</Section>
        {from && <Section title="Or just one database" meta={items && size(sum(items, (i) => i.size))}>
        <ErrorNote error={error} />
        {!items && !error && <Waiting>Looking at your databases…</Waiting>}
        {items?.length === 0 && <p>This server has no databases you can see.</p>}
        {items?.length > 0 && <RowList>{dbs.map(({ db, list }) => (
              <RowItem key={db} title={db} text={`${plural(list.length, 'collection')}, ${size(sum(list, (i) => i.size))}`}>
                <Act size="sm" variant="outline" disabled={!ready} aria-label={`Back up ${db}`} onAct={start(db)} onError={showError} busy="Starting…">Back up</Act></RowItem>))}</RowList>}
          {AWARE}
        </Section>}
      </Panes>
      {from && <Bar><Act disabled={!ready || !items?.length} onAct={start(null)} onError={showError} busy="Starting…">Back up everything</Act>{lock.on && !lockReady(lock) && <span className="text-sm text-muted-foreground">Type the password twice first</span>}</Bar>}</>}
      {tab === 'auto' && <Panes>{schedules && <Section title="Automatic backups" meta={schedules.length ? `${schedules.filter((s) => s.on).length} on` : null}><Schedules list={schedules} onList={setSchedules} prefer={app[from]?.saved} /></Section>}</Panes>}
      {tab === 'made' && <Panes>{made && <Section title="Backups you've made" meta={made.length ? size(sum(made, (b) => b.size)) : null}>
        {made.length ? <RowList>{made.map((b) => (
          <RowItem key={b.file} title={b.name} text={<>{b.locked && <><Lock className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />Locked. </>}{`${new Date(b.at).toLocaleString()}, ${size(b.size)}`}</>}><Row>
            <Act size="sm" variant="outline" disabled={busy} aria-label={`Check ${b.name}`} title="Find out whether it can still be restored" busy="Starting…" onAct={() => (b.locked ? setWork({ name: 'check', backup: b }) : startWork('check', b))} onError={showError}>Check</Act>
            {b.locked && <Button size="sm" variant="outline" disabled={busy} aria-label={`Save an unlocked copy of ${b.name}`} onClick={() => setWork({ name: 'unlock', backup: b })}>Unlock</Button>}
            <Act size="sm" variant="outline" aria-label={`View ${b.name} in its folder`} onAct={() => api('backups/reveal', { file: b.file })} onError={showError}>View in folder</Act><Button size="sm" variant="outline" aria-label={`Restore ${b.name}`} onClick={() => { set({ restoreFile: b.file }); go('restore'); }}>Restore</Button></Row></RowItem>))}</RowList>
          : <Note title="None yet" detail={`Backups are saved in ${folders.backup}, unless you choose another folder. They'll be listed here, ready to restore.`} />}
      </Section>}</Panes>}
      <BackupDialog work={work} onClose={() => setWork(null)} />
    </Screen>
  );
}
