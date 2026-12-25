import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { api, go, poll, set, useApp } from '@/lib/store';
import { Act, Choices, ErrorNote, Row } from '@/components/common/bits';
import { SaveTo } from '@/components/common/folder';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

const FORMATS = [
  { value: 'csv', title: 'A spreadsheet (CSV)', text: 'One column for every field.' },
  { value: 'json', title: 'Another program (JSON)', text: 'One list of documents.' },
  { value: 'jsonl', title: 'Large data (JSON Lines)', text: 'One document per line.' },
];
/** Saves everything a search or an aggregation finds. `query` is what the server is asked, and `about` says it in words. */
export function ExportResults({ where, query, about }) {
  const { folders, task } = useApp();
  const [open, setOpen] = useState(false);
  const [o, setO] = useState({ format: 'csv', folder: '', gzip: false });
  const [error, setError] = useState(null);
  const edit = (patch) => setO({ ...o, ...patch });
  const start = async () => {
    setError(null);
    set({ task: await api('explore/export', { ...query, ...where, ...o }) });
    setOpen(false);
    go('export'); // Where its progress is shown.
    await poll();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null); }}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><FileDown aria-hidden="true" />Export</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Export these results</DialogTitle><DialogDescription className="break-words">{about} All of it is saved, not only the page you see.</DialogDescription></DialogHeader>
        <Choices label="What will you use the file for?" value={o.format} onChange={(format) => edit({ format })} options={FORMATS} />
        <SaveTo folder={o.folder} fallback={folders.export} onPick={(folder) => edit({ folder })} />
        <label className="flex items-center gap-3"><Checkbox checked={o.gzip} onCheckedChange={(v) => edit({ gzip: v === true })} />Compress the file (.gz)</label>
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={() => setOpen(false)}>Go back</Button><Act disabled={task?.status === 'running'} busy="Starting…" onError={setError} onAct={start}>{task?.status === 'running' ? 'Something else is running' : 'Export'}</Act></Row>
      </DialogContent>
    </Dialog>
  );
}
