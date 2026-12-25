import { useEffect, useState } from 'react';
import { api, go, poll, set, showError, useApp } from '@/lib/store';
import { ns, plural, size } from '@/lib/format';
import { Act, Bar, Choices, ErrorNote, Field, Intro, NameAs, Note, Panes, Row, Screen, Section } from '@/components/common/bits';
import { PlacePicker } from '@/components/common/folder';
import { ServerPicker } from '@/components/connections/picker';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Busy, TaskPanel } from '@/components/tasks/task';

export function Restore() {
  const { task, folders, side, restoreFile } = useApp();
  const to = side.restore;
  const [backups, setBackups] = useState(null);
  const [file, setFile] = useState(restoreFile);
  const [inside, setInside] = useState(null);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [skip, setSkip] = useState(new Set()); // Collections that are left out, as "database.collection".
  const [rename, setRename] = useState({});
  const [error, setError] = useState(null);
  const showing = task?.kind === 'restore';
  useEffect(() => { if (!showing) api('backups').then((list) => { setBackups(list); setFile((f) => f || list[0]?.file || ''); }, setError); }, [showing]);
  useEffect(() => {
    if (!file) return undefined;
    let current = true;
    setInside(null); setError(null); setRename({}); setLocked(false); setPassword(''); setSkip(new Set());
    api('backup/inspect', { file }).then((r) => { if (current) { setLocked(r.locked); if (!r.locked) setInside(r.items); } }, (e) => current && setError(e));
    return () => { current = false; };
  }, [file]);
  if (showing) return <TaskPanel />;
  const dbs = inside && [...new Set(inside.map((i) => i.db))];
  const chosen = inside?.filter((i) => !skip.has(ns(i))) ?? [];
  const turn = (list, on) => { const next = new Set(skip); for (const i of list) if (on) next.delete(ns(i)); else next.add(ns(i)); setSkip(next); };
  const unlock = async () => { setError(null); const { items } = await api('backup/inspect', { file, password }); setInside(items); };
  const listed = backups?.slice(0, 12) ?? [];
  const options = listed.map((b) => ({ value: b.file, title: b.name, text: `${b.locked ? 'Locked. ' : ''}${new Date(b.at).toLocaleString()}, ${size(b.size)}` }));
  if (file && !listed.some((b) => b.file === file)) options.unshift({ value: file, title: file.split(/[\\/]/).pop(), text: file });
  return (
    <Screen>
      <Intro title={<>Restore <span className="text-violet">a backup</span></>} art="restore">Put a backup back on any server. Collections that already exist there are left alone.</Intro>
      <Panes cols="1fr 1.15fr 1fr"><Section n="01" title="Backup file">
        <Busy />
        {options.length > 0 ? <Choices label="Which backup?" value={file} onChange={setFile} options={options} /> : backups && <Note title="No backups yet" detail={`Backups you make are saved in ${folders.backup} and listed here. If you have one somewhere else, choose the file yourself.`}><Button size="sm" variant="outline" onClick={() => { set({ backupTab: 'now' }); go('backup'); }}>Make a backup</Button></Note>}
        <Row><PlacePicker pickFile="backup" start={folders.backup} onPick={setFile}>{file ? 'Choose another file' : 'Choose a file'}</PlacePicker></Row>
        <p className="text-sm text-muted-foreground">Files made by mongodump with --archive work too.</p>
      </Section>
      <Section n="02" title="What's inside" meta={inside && plural(inside.length, 'collection')}>
        {!file && <p className="text-muted-foreground">Choose a backup, and you'll see what's in it.</p>}
        {locked && !inside && <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (password) unlock().catch(setError); }}><Field className="w-full max-w-sm" label="This backup is locked. What's its password?" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /><Act type="button" disabled={!password} busy="Opening…" onError={setError} onAct={unlock}>Open it</Act></form>}
        <ErrorNote error={error} />
        {inside && <div className="grid gap-4"><p className="text-sm text-muted-foreground">All of it is put back. Untick what you don't need.</p>
          <ul className="border">{dbs.map((db) => { const list = inside.filter((i) => i.db === db); const on = list.filter((i) => !skip.has(ns(i))).length; return (
            <li key={db} className="grid gap-2 border-b bg-background px-4 py-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4"><label className="flex min-h-9 items-center gap-3 font-semibold break-all"><Checkbox checked={on === list.length ? true : on ? 'indeterminate' : false} onCheckedChange={(v) => turn(list, v === true)} />{db}<span className="font-normal text-muted-foreground">{on} of {list.length}</span></label>
                {on > 0 && <NameAs label="Restore as" value={rename[db] ?? db} onChange={(name) => setRename({ ...rename, [db]: name })} />}</div>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-x-6 pl-7">{list.map((i) => <li key={i.name}><label className="flex min-h-8 items-center gap-3 break-all"><Checkbox checked={!skip.has(ns(i))} onCheckedChange={(v) => turn([i], v === true)} />{i.name}{i.type === 'view' && <span className="text-sm text-muted-foreground">View</span>}</label></li>)}</ul>
            </li>); })}</ul></div>}
      </Section>
      <Section n="03" title="Server"><ServerPicker side={to} prefer="target" onSide={(s) => set({ side: { ...side, restore: s } })} label="Where should it go?" /></Section></Panes>
      <Bar><Act disabled={!chosen.length || !to || task?.status === 'running'} busy="Starting…" onError={showError} onAct={async () => { set({ task: await api('restore', { side: to, file, rename, only: skip.size ? chosen.map(ns) : null, password: locked ? password : null }) }); await poll(); }}>{skip.size && chosen.length ? `Restore ${plural(chosen.length, 'collection')}` : 'Restore this backup'}</Act>{(!chosen.length || !to) && <span className="text-sm text-muted-foreground">{!inside ? (locked ? 'Open the backup first' : 'Choose a backup first') : !chosen.length ? 'Tick at least one collection' : 'Connect a server first'}</span>}</Bar>
    </Screen>
  );
}
