import { useEffect, useState } from 'react';
import { api, go, poll, set, showError, useApp } from '@/lib/store';
import { ns, plural, size } from '@/lib/format';
import { Act, Bar, Choices, ErrorNote, Field, Intro, Note, Row, Section } from '@/components/common/bits';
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
    <>
      <Intro title={<>Restore <span className="text-violet">a backup</span></>} art="restore">Put a backup back on any server. Collections that already exist there are left alone.</Intro>
      <Section n="01" title="Backup file">
        <Busy />
        {options.length > 0 ? <Choices label="Which backup?" value={file} onChange={setFile} options={options} /> : backups && <Note title="No backups yet" detail={`Backups you make are saved in ${folders.backup} and listed here. If you have one somewhere else, choose the file yourself.`}><Button size="sm" variant="outline" onClick={() => go('backup')}>Make a backup</Button></Note>}
        <Row><PlacePicker pickFile="backup" start={folders.backup} onPick={setFile}>{file ? 'Choose another file' : 'Choose a file'}</PlacePicker></Row>
        <p className="text-sm text-muted-foreground">Files made by mongodump with --archive work too.</p>
        {locked && !inside && <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (password) unlock().catch(setError); }}><Field className="w-full max-w-sm" label="This backup is locked. What's its password?" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /><Act type="button" disabled={!password} busy="Opening…" onError={setError} onAct={unlock}>Open it</Act></form>}
        <ErrorNote error={error} />
        {inside && <div className="grid gap-4"><h3 className="font-semibold">What's inside: {plural(inside.length, 'collection')}</h3><p className="text-sm text-muted-foreground">All of it is put back. Untick what you don't need.</p>
          <ul className="border">{dbs.map((db) => { const list = inside.filter((i) => i.db === db); const on = list.filter((i) => !skip.has(ns(i))).length; return (
            <li key={db} className="grid gap-3 border-b bg-background p-4 last:border-b-0">
              <div className="flex flex-wrap items-end justify-between gap-4"><label className="flex min-h-9 items-center gap-3 font-semibold break-all"><Checkbox checked={on === list.length ? true : on ? 'indeterminate' : false} onCheckedChange={(v) => turn(list, v === true)} />{db}<span className="font-normal text-muted-foreground">{on} of {list.length}</span></label>
                {on > 0 && <Field label="Restore as" className="w-full max-w-xs" value={rename[db] ?? db} onChange={(e) => setRename({ ...rename, [db]: e.target.value })} />}</div>
              <ul className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-x-6 gap-y-1 overflow-y-auto pl-7">{list.map((i) => <li key={i.name}><label className="flex min-h-8 items-center gap-3 break-all"><Checkbox checked={!skip.has(ns(i))} onCheckedChange={(v) => turn([i], v === true)} />{i.name}{i.type === 'view' && <span className="text-sm text-muted-foreground">View</span>}</label></li>)}</ul>
            </li>); })}</ul></div>}
      </Section>
      <Section n="02" title="Server"><ServerPicker side={to} prefer="target" onSide={(s) => set({ side: { ...side, restore: s } })} label="Where should it go?" /></Section>
      <Bar><Act disabled={!chosen.length || !to || task?.status === 'running'} busy="Starting…" onError={showError} onAct={async () => { set({ task: await api('restore', { side: to, file, rename, only: skip.size ? chosen.map(ns) : null, password: locked ? password : null }) }); await poll(); }}>{skip.size && chosen.length ? `Restore ${plural(chosen.length, 'collection')}` : 'Restore this backup'}</Act>{(!chosen.length || !to) && <span className="text-sm text-muted-foreground">{!inside ? (locked ? 'Open the backup first' : 'Choose a backup first') : !chosen.length ? 'Tick at least one collection' : 'Connect a server first'}</span>}</Bar>
    </>
  );
}
