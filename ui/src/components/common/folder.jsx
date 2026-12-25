import { useState } from 'react';
import { CornerLeftUp, FileArchive, FileText, Folder } from 'lucide-react';
import { api, showError } from '@/lib/store';
import { Act, ErrorNote, Row } from '@/components/common/bits';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const WORDS = { backup: { title: 'Choose a backup file', none: 'No folders or backup files here.' }, data: { title: 'Choose a file to import', none: 'No folders, Excel, CSV or JSON files here.' } };
/** A small file window. `pickFile` is 'backup' or 'data' to choose a file. Without it, you choose a folder. */
export function PlacePicker({ start, onPick, pickFile, children }) {
  const Icon = pickFile === 'data' ? FileText : FileArchive;
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(null);
  const [error, setError] = useState(null);
  const look = async (folder, near) => { setError(null); try { setAt(await api('browse', { folder, files: pickFile, near })); } catch (e) { setError(e); } };
  const pick = (path) => { onPick(path); setOpen(false); };
  const item = 'flex min-h-11 w-full items-center gap-3 border-b px-4 py-2 text-left break-all transition-colors hover:bg-muted';
  return (
    <>
      <Button type="button" variant="outline" onClick={() => { setOpen(true); look(start, true); }}>{children}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{pickFile ? WORDS[pickFile].title : 'Choose a folder'}</DialogTitle><DialogDescription className="break-all">{at?.path ?? 'Opening…'}</DialogDescription></DialogHeader>
          <ErrorNote error={error} />
          {at && <>
            <Row className="gap-2">{at.places.map((p) => <Button key={p.path} size="sm" variant="outline" onClick={() => look(p.path)}>{p.name}</Button>)}</Row>
            <ul className="h-64 overflow-y-auto border" aria-label="Contents">
              {at.parent && <li><button type="button" className={item} onClick={() => look(at.parent)}><CornerLeftUp className="size-4 shrink-0" aria-hidden="true" />Up one folder</button></li>}
              {at.folders.map((f) => <li key={f.path}><button type="button" className={item} onClick={() => look(f.path)}><Folder className="size-4 shrink-0 text-from" aria-hidden="true" />{f.name}<span className="sr-only">, folder</span></button></li>)}
              {at.files.map((f) => <li key={f.path}><button type="button" className={item} onClick={() => pick(f.path)}><Icon className="size-4 shrink-0 text-to" aria-hidden="true" />{f.name}<span className="sr-only">, file</span></button></li>)}
              {!at.folders.length && !at.files.length && <li className="p-4 text-muted-foreground">{pickFile ? WORDS[pickFile].none : 'No folders inside this one.'}</li>}
            </ul>
          </>}
          <Row className="justify-end"><Button variant="outline" onClick={() => setOpen(false)}>Go back</Button>{!pickFile && <Button disabled={!at} onClick={() => pick(at.path)}>Use this folder</Button>}</Row>
        </DialogContent>
      </Dialog>
    </>
  );
}
/** After something was saved: its folder, or that folder with the file picked out. */
export const ShowFolder = ({ size, variant = 'outline' }) => <><Act size={size} variant={variant} onAct={() => api('task/open', {})} onError={showError}>Open folder</Act><Act size={size} variant="outline" onAct={() => api('task/reveal', {})} onError={showError}>View in folder</Act></>;

export const SaveTo = ({ folder, fallback, onPick }) => (
  <div className="grid gap-2"><h3 className="font-semibold">Save to</h3>
    <Row><p className="min-w-0 flex-1 basis-60 border border-dashed border-input px-3 py-2.5 text-sm break-all">{folder || fallback}</p><PlacePicker start={folder} onPick={onPick}>Change folder</PlacePicker></Row></div>
);
