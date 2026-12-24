import { useEffect, useState } from 'react';
import { api, go, poll, set, showError, useApp } from '@/lib/store';
import { plural, size } from '@/lib/format';
import { Act, Bar, Choices, ErrorNote, Field, Intro, Note, Row, Section } from '@/components/common/bits';
import { PlacePicker } from '@/components/common/folder';
import { ServerPicker } from '@/components/connections/server';
import { Button } from '@/components/ui/button';
import { Busy, TaskPanel } from '@/components/tasks/task';

export function Restore() {
  const { task, folders, side, restoreFile } = useApp();
  const to = side.restore;
  const [backups, setBackups] = useState(null);
  const [file, setFile] = useState(restoreFile);
  const [inside, setInside] = useState(null);
  const [rename, setRename] = useState({});
  const [error, setError] = useState(null);
  const showing = task?.kind === 'restore';
  useEffect(() => { if (!showing) api('backups').then((list) => { setBackups(list); setFile((f) => f || list[0]?.file || ''); }, setError); }, [showing]);
  useEffect(() => {
    if (!file) return undefined;
    let current = true;
    setInside(null); setError(null); setRename({});
    api('backup/inspect', { file }).then((r) => current && setInside(r), (e) => current && setError(e));
    return () => { current = false; };
  }, [file]);
  if (showing) return <TaskPanel />;
  const dbs = inside && [...new Set(inside.map((i) => i.db))];
  const listed = backups?.slice(0, 12) ?? [];
  const options = listed.map((b) => ({ value: b.file, title: b.name, text: `${new Date(b.at).toLocaleString()}, ${size(b.size)}` }));
  if (file && !listed.some((b) => b.file === file)) options.unshift({ value: file, title: file.split(/[\\/]/).pop(), text: file });
  return (
    <>
      <Intro title={<>Restore <span className="text-violet">a backup</span></>} art="restore">Put a backup back on any server. Collections that already exist there are left alone.</Intro>
      <Section n="01" title="Backup file">
        <Busy />
        {options.length > 0 ? <Choices label="Which backup?" value={file} onChange={setFile} options={options} /> : backups && <Note title="No backups yet" detail={`Backups you make are saved in ${folders.backup} and listed here. If you have one somewhere else, choose the file yourself.`}><Button size="sm" variant="outline" onClick={() => go('backup')}>Make a backup</Button></Note>}
        <Row><PlacePicker pickFile="backup" start={folders.backup} onPick={setFile}>{file ? 'Choose another file' : 'Choose a file'}</PlacePicker></Row>
        <p className="text-sm text-muted-foreground">Files made by mongodump with --archive work too.</p>
        <ErrorNote error={error} />
        {inside && <div className="grid gap-4"><h3 className="font-semibold">What's inside: {plural(inside.length, 'collection')}</h3>
          <ul className="border">{dbs.map((db) => (
            <li key={db} className="flex flex-wrap items-start justify-between gap-4 border-b p-4 last:border-b-0"><span className="max-w-md min-w-0"><span className="block font-semibold break-all">{db}</span><span className="text-sm break-all text-muted-foreground">{inside.filter((i) => i.db === db).map((i) => i.name).slice(0, 8).join(', ')}{inside.filter((i) => i.db === db).length > 8 ? ' and more' : ''}</span></span>
              <Field label="Restore as" className="w-full max-w-xs" value={rename[db] ?? db} onChange={(e) => setRename({ ...rename, [db]: e.target.value })} /></li>))}</ul></div>}
      </Section>
      <Section n="02" title="Server"><ServerPicker side={to} prefer="target" onSide={(s) => set({ side: { ...side, restore: s } })} label="Where should it go?" /></Section>
      <Bar><Act disabled={!inside || !to || task?.status === 'running'} busy="Starting…" onError={showError} onAct={async () => { set({ task: await api('restore', { side: to, file, rename }) }); await poll(); }}>Restore this backup</Act>{(!inside || !to) && <span className="text-sm text-muted-foreground">{inside ? 'Connect a server first' : 'Choose a backup first'}</span>}</Bar>
    </>
  );
}
