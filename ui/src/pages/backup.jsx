import { useEffect, useState } from 'react';
import { api, go, poll, set, showError, useApp } from '@/lib/store';
import { plural, size, sum } from '@/lib/format';
import { Act, ErrorNote, Intro, Note, Row, Section, useWide } from '@/components/common/bits';
import { SaveTo } from '@/components/common/folder';
import { Schedules, useSchedules } from '@/components/tasks/schedules';
import { ServerPicker } from '@/components/connections/picker';
import { Busy, TaskPanel } from '@/components/tasks/task';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { useInventory } from '@/lib/inventory';

const AWARE = <p className="max-w-[65ch] text-sm text-muted-foreground">If your app is saving data while the backup runs, collections are saved at slightly different moments. For an exact point in time, stop your app first. The file holds your data unencrypted, so keep it somewhere safe.</p>;
export function Backup() {
  const app = useApp();
  const { task, folders, side } = app;
  const from = side.backup;
  const roomy = useWide(100);
  const { items, error } = useInventory(from);
  const [folder, setFolder] = useState('');
  const showing = task?.kind === 'backup';
  const [made, setMade] = useState(null);
  const [schedules, setSchedules] = useSchedules();
  const latest = schedules?.map((s) => s.last?.at).join();
  useEffect(() => { if (!showing) api('backups').then(setMade, () => {}); }, [showing, latest]);
  if (task?.kind === 'backup') return <TaskPanel />;
  const busy = task?.status === 'running';
  const start = (db) => async () => { set({ task: await api('backup', { side: from, db, folder }) }); await poll(); };
  const dbs = items && [...new Set(items.map((i) => i.db))].map((db) => ({ db, list: items.filter((i) => i.db === db) }));
  return (
    <>
      <Intro title={<>Back up <span className="text-good">in one click</span></>} art="backup">Everything goes into one compressed file: documents, indexes, settings and views. Your server is only read.</Intro>
      <Section n="01" title="Server"><Busy /><ServerPicker side={from} onSide={(s) => set({ side: { ...side, backup: s } })} label="Which server do you want to back up?" /></Section>
      {from && <Section n="02" title="Back up" meta={items && size(sum(items, (i) => i.size))}>
        <ErrorNote error={error} />
        {!items && !error && <Waiting>Looking at your databases…</Waiting>}
        {items?.length === 0 && <p>This server has no databases you can see.</p>}
        {items?.length > 0 && <div className={roomy ? 'grid grid-cols-2 gap-14' : 'grid gap-6'}>
          <div className="grid content-start gap-6">
          <SaveTo folder={folder} fallback={folders.backup} onPick={setFolder} />
          <div><Act disabled={busy} onAct={start(null)} onError={showError} busy="Starting…">Back up everything</Act></div>
          {roomy && AWARE}</div>
          <div className="grid content-start gap-3"><h3 className="font-semibold">Or just one database</h3>
            <ul className="border">{dbs.map(({ db, list }) => (
              <li key={db} className="flex flex-wrap items-center justify-between gap-4 border-b p-4 last:border-b-0"><span className="min-w-0"><span className="block font-semibold break-all">{db}</span><span className="text-sm text-muted-foreground">{plural(list.length, 'collection')}, {size(sum(list, (i) => i.size))}</span></span>
                <Act size="sm" variant="outline" disabled={busy} aria-label={`Back up ${db}`} onAct={start(db)} onError={showError} busy="Starting…">Back up</Act></li>))}</ul></div>
          {!roomy && AWARE}
        </div>}
      </Section>}
      {schedules && <Section title="Automatic backups" meta={schedules.length ? `${schedules.filter((s) => s.on).length} on` : null}><Schedules list={schedules} onList={setSchedules} prefer={app[from]?.saved} /></Section>}
      {made && <Section title="Backups you've made" meta={made.length ? size(sum(made, (b) => b.size)) : null}>
        {made.length ? <ul className="border">{made.slice(0, 6).map((b) => (
          <li key={b.file} className="flex flex-wrap items-center justify-between gap-4 border-b bg-background p-4 last:border-b-0"><span className="min-w-0"><span className="block font-semibold break-all">{b.name}</span><span className="text-sm text-muted-foreground">{new Date(b.at).toLocaleString()}, {size(b.size)}</span></span><Row><Act size="sm" variant="outline" aria-label={`View ${b.name} in its folder`} onAct={() => api('backups/reveal', { file: b.file })} onError={showError}>View in folder</Act><Button size="sm" variant="outline" aria-label={`Restore ${b.name}`} onClick={() => { set({ restoreFile: b.file }); go('restore'); }}>Restore</Button></Row></li>))}</ul>
          : <Note title="None yet" detail={`Backups are saved in ${folders.backup}, unless you choose another folder. They'll be listed here, ready to restore.`} />}
      </Section>}
    </>
  );
}
