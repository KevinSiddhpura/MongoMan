import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Plus, X } from 'lucide-react';
import { api, poll, set, showError, taskProgress, useApp } from '@/lib/store';
import { num, plural } from '@/lib/format';
import { Act, ErrorNote, Field, Note, Row } from '@/components/common/bits';
import { Meter } from '@/components/tasks/progress-tree';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';

const WHAT = [['set', 'Set a field'], ['add', 'Add to a number'], ['rename', 'Rename a field'], ['unset', 'Remove a field']];
const KINDS = [['text', 'Text'], ['number', 'Number'], ['flag', 'Yes or no'], ['date', 'Date'], ['empty', 'Empty (null)'], ['code', 'List or object']];
const HOLD = { text: 'New value', number: 'For example 42', date: 'For example 2026-01-31', code: '["a", "b"]' };
const line = () => ({ key: Math.random(), op: 'set', field: '', kind: 'text', value: '', to: '' });
const filled = (c) => c.field.trim() && (c.op === 'unset' || (c.op === 'rename' ? c.to.trim() : c.op === 'set' && ['text', 'empty', 'flag'].includes(c.kind) ? true : c.value.trim()));
const isBulk = (task) => ['edit', 'delete'].includes(task?.kind);

const Pick = ({ label, options, ...props }) => <NativeSelect aria-label={label} {...props}>{options.map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}</NativeSelect>;

function Changes({ list, setList, known }) {
  const id = useId();
  const edit = (i, patch) => setList(list.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  const text = { autoComplete: 'off', spellCheck: false, className: 'w-44 flex-1' };
  return (
    <div className="grid gap-3">
      <datalist id={id}>{known.map((k) => <option key={k} value={k} />)}</datalist>
      <ul className="grid gap-3">{list.map((c, i) => (
        <li key={c.key} role="group" aria-label={`Change ${i + 1}`} className="flex flex-wrap items-center gap-2">
          <Pick label="What to do" options={WHAT} value={c.op} onChange={(e) => edit(i, { op: e.target.value, value: '' })} />
          <Input {...text} list={id} aria-label="Field" placeholder="Field, such as city" value={c.field} onChange={(e) => edit(i, { field: e.target.value })} />
          {c.op === 'set' && <Pick label="Kind of value" options={KINDS} value={c.kind} onChange={(e) => edit(i, { kind: e.target.value, value: e.target.value === 'flag' ? 'true' : '' })} />}
          {c.op === 'set' && c.kind === 'flag' && <Pick label="New value" options={[['true', 'Yes (true)'], ['false', 'No (false)']]} value={c.value} onChange={(e) => edit(i, { value: e.target.value })} />}
          {c.op === 'set' && HOLD[c.kind] && <Input {...text} aria-label="New value" placeholder={HOLD[c.kind]} value={c.value} onChange={(e) => edit(i, { value: e.target.value })} />}
          {c.op === 'add' && <Input {...text} aria-label="Amount" placeholder="Amount, such as 5 or -5" value={c.value} onChange={(e) => edit(i, { value: e.target.value })} />}
          {c.op === 'rename' && <Input {...text} aria-label="New name" placeholder="New name" value={c.to} onChange={(e) => edit(i, { to: e.target.value })} />}
          {list.length > 1 && <Button type="button" variant="ghost" size="icon" aria-label={`Remove change ${i + 1}`} onClick={() => setList(list.filter((_, n) => n !== i))}><X aria-hidden="true" /></Button>}
        </li>))}</ul>
      <div><Button type="button" variant="link" onClick={() => setList([...list, line()])}><Plus aria-hidden="true" />Add another change</Button></div>
    </div>
  );
}

const Value = ({ text }) => (text === null ? <span className="text-muted-foreground">No such field</span> : <span className="wrap-anywhere">{text}</span>);
function Examples({ list, matched }) {
  return (
    <section aria-label="Preview" className="grid gap-3">
      <h3 className="font-semibold">{matched > list.length ? `The first ${list.length} of ${num(matched)}` : 'What it does'}</h3>
      <ul className="grid gap-3">{list.map((d) => (
        <li key={d.id} className="grid gap-2 rounded-lg border border-input p-4">
          <p className="text-sm break-all text-muted-foreground">{d.id}</p>
          {d.fields ? <dl className="grid gap-2">{d.fields.map((f) => (
            <div key={f.field} className="grid gap-x-4 grid-cols-[9rem_minmax(0,1fr)]"><dt className="font-medium wrap-anywhere">{f.field}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-3">{f.before === f.after ? <span className="text-muted-foreground">Stays the same</span> : <><Value text={f.before} /><ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-label="becomes" /><strong className="font-semibold"><Value text={f.after} /></strong></>}</dd></div>))}</dl>
            : <p className="line-clamp-3 text-sm wrap-anywhere">{d.text}</p>}
        </li>))}</ul>
    </section>
  );
}

/** Asks what to change, shows what would happen, and starts it once the collection's name has been typed. */
export function BulkDialog({ action, where, search, words, known, onClose }) {
  const { folders } = useApp();
  const del = action === 'delete';
  const [list, setList] = useState([line()]);
  const [look, setLook] = useState(null);
  const [error, setError] = useState(null);
  const [backup, setBackup] = useState(true);
  const [typed, setTyped] = useState('');
  const body = { ...where, ...search, action, changes: del ? null : list };
  const turn = useRef(0); // Goes up with every edit, so an answer about an older version is never shown.
  const preview = async () => {
    const mine = ++turn.current;
    setError(null); setLook(null); setTyped('');
    try { const found = await api('bulk/preview', body); if (mine === turn.current) setLook(found); } catch (err) { if (mine === turn.current) throw err; }
  };
  useEffect(() => { if (del) preview().catch(setError); }, []);
  const start = async () => { setError(null); await api('bulk/start', { ...body, expect: look.matched, backup, confirm: typed }); await poll(); onClose(); };
  const every = !words;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>{del ? 'Delete these documents' : 'Change these documents'}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{every ? <>You haven't searched for anything, so this is for <strong>every document</strong> in {where.name}.</> : <>Every document in {where.name} where {words}. That's all of them, not only the ones on this page.</>}</DialogDescription></DialogHeader>
        {!del && <Changes list={list} known={known} setList={(next) => { turn.current++; setList(next); setLook(null); setTyped(''); setError(null); }} />}
        {!del && !look && <Row><Act disabled={!list.every(filled)} busy="Looking…" onError={setError} onAct={preview}>Show me what happens</Act><p className="text-sm text-muted-foreground">Nothing is changed yet.</p></Row>}
        {del && !look && !error && <p role="status">Counting the documents…</p>}
        <ErrorNote error={error}>{del && <Act size="sm" variant="outline" onError={setError} onAct={preview}>Look again</Act>}</ErrorNote>
        {look && (look.matched === 0 ? <Note title="No documents match that search" detail="There's nothing to do." /> : <>
          <p role="status" className="text-lg"><strong>{plural(look.matched, 'document')}</strong> will be {del ? 'deleted' : 'changed'}.</p>
          {look.notes.map((n) => <Note key={n} kind="warn" title={n} />)}
          <Examples list={look.examples} matched={look.matched} />
          <label className="flex items-start gap-3"><Checkbox className="mt-1" checked={backup} onCheckedChange={(v) => setBackup(v === true)} /><span>Back up {where.name} first<span className="block text-sm wrap-anywhere text-muted-foreground">{backup ? `The whole collection is saved in ${folders.backup} and checked. If that fails, nothing is ${del ? 'deleted' : 'changed'}.` : 'Without a backup, there\'s no way to get the old documents back.'}</span></span></label>
          <Field label={`Type "${where.name}" to confirm`} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </>)}
        <Row className="justify-end"><Button variant="outline" onClick={onClose}>Go back</Button>{look?.matched > 0 && <Act variant={del ? 'destructive' : 'default'} disabled={typed !== where.name} busy="Starting…" onError={(e) => { setError(e); setLook(null); }} onAct={start}>{del ? 'Delete' : 'Change'} {plural(look.matched, 'document')}</Act>}</Row>
      </DialogContent>
    </Dialog>
  );
}

const TITLE = { edit: { running: 'Changing documents', done: 'Your documents are changed', failed: 'The change stopped before the end', cancelled: 'You stopped the change' }, delete: { running: 'Deleting documents', done: 'The documents are deleted', failed: 'Deleting stopped before the end', cancelled: 'You stopped deleting' } };
/** Progress and result, above the documents they were in. */
export function BulkPanel({ where, onDone }) {
  const { task } = useApp();
  const mine = isBulk(task) && task.side === where.side && task.db === where.db && task.name === where.name;
  const running = mine && task.status === 'running';
  // A small one can be over before the first look, so the end is noticed by which job it is.
  const ended = mine && !running ? task.startedAt : null;
  const known = useRef(ended);
  useEffect(() => { if (ended && ended !== known.current) { known.current = ended; onDone(); } }, [ended]);
  if (!mine) return null;
  const word = task.kind === 'edit' ? 'changed' : 'deleted';
  const total = task.items[0].total;
  if (running) {
    const saving = task.step === 'saving';
    const { percent } = taskProgress(task);
    const label = saving ? 'Backing up the collection first' : task.step === 'finding' ? 'Finding the documents' : `${num(task.items[0].done)} of ${plural(total, 'document')}`;
    return <section aria-label={TITLE[task.kind].running} className="grid gap-3 border-b px-5 py-5"><Row className="justify-between"><h3 className="font-semibold">{TITLE[task.kind].running}</h3><p className="tabular-nums">{percent}%</p></Row><Meter value={percent} label={TITLE[task.kind].running} className="h-6" /><Row className="justify-between"><p className="text-muted-foreground">{label}</p><Act size="sm" variant="outline" onError={showError} onAct={async () => { await api('task/cancel', {}); await poll(); }}>Stop</Act></Row></section>;
  }
  const same = task.status === 'done' && task.changed < total ? ` ${plural(total - task.changed, 'document')} stayed the same, because there was nothing to change or ${total - task.changed === 1 ? 'it' : 'they'} no longer matched.` : '';
  const many = task.changed || !task.atLeast ? `${task.atLeast ? 'At least ' : ''}${plural(task.changed, 'document')} ${task.changed === 1 ? 'was' : 'were'} ${word}.` : `Some documents may have been ${word}.`;
  return (
    <div className="border-b px-5 py-5">
      <Note kind={{ done: 'good', failed: 'bad', cancelled: 'warn' }[task.status]} title={TITLE[task.kind][task.status]} detail={[task.error && [task.error.title, task.error.detail].filter(Boolean).join('. '), many + same, task.file && `The backup from before is ${task.file}. To get documents back, restore it under a new database name and compare.`].filter(Boolean).join(' ')} fix={task.error?.fix}>
        <Row className="mt-2">{task.file && <Act size="sm" variant="outline" onError={showError} onAct={() => api('task/open', {})}>Open the backup folder</Act>}<Act size="sm" variant="outline" onError={showError} onAct={async () => { await api('task/clear', {}); set({ task: null }); }}>Close</Act></Row>
      </Note>
    </div>
  );
}
