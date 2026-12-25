import { useEffect, useId, useState } from 'react';
import { FileText } from 'lucide-react';
import { api, poll, set, showError, useApp } from '@/lib/store';
import { ns, num, plural, size } from '@/lib/format';
import { Act, Bar, ErrorNote, Field, Intro, Note, Row, Section } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { PlacePicker } from '@/components/common/folder';
import { Lines } from '@/components/explore/value';
import { Waiting } from '@/components/common/pixels';
import { ServerPicker } from '@/components/connections/picker';
import { Busy, TaskPanel } from '@/components/tasks/task';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useInventory } from '@/lib/inventory';

const TYPES = { text: 'Text', number: 'Number', boolean: 'True or false', date: 'Date', id: 'ObjectId', json: 'List or object' };
const FORMATS = [['Excel', 'A workbook that ends in .xlsx. Pick a sheet, and each of its rows becomes a document. Dates and numbers stay what they are.'], ['CSV', 'A table, saved as text. Each row becomes a document, and each column a field. You can rename or leave out columns next.'], ['JSON and JSON Lines', 'Documents from MongoDB or another program. Lists and nested fields stay as they are.'], ['Compressed files', 'A CSV or JSON file that ends in .gz works too. There\'s no need to unpack it.']];
const SEPARATORS = [[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], ['|', 'Vertical bar']];

function Columns({ look, columns, onColumns }) {
  // Sorted by what's in the file, so a row doesn't move while its new name is typed.
  const [rows, sort] = useSort(look.columns.map((c, i) => ({ c, i })), { name: ({ c }) => c.name, holds: ({ c }) => TYPES[c.guess], example: ({ c }) => c.example });
  const edit = (i, patch) => onColumns(columns.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  return (
    <Table>
      <TableHeader><TableRow><TableHead className="w-14">Use</TableHead><SortHead sort={sort} by="name">Field name</SortHead><SortHead sort={sort} by="holds">Holds</SortHead><SortHead sort={sort} by="example">First value</SortHead></TableRow></TableHeader>
      <TableBody>{rows.map(({ c, i }) => {
        const mine = columns[i];
        return (
          <TableRow key={i}>
            <TableCell><span className="flex min-h-9 items-center"><Checkbox aria-label={`Use the column ${c.name}`} checked={mine.use} onCheckedChange={(v) => edit(i, { use: v === true })} /></span></TableCell>
            <TableCell><Input aria-label={`Field name for the column ${c.name}`} className="min-w-44" spellCheck={false} disabled={!mine.use} value={mine.name} onChange={(e) => edit(i, { name: e.target.value })} /></TableCell>
            <TableCell><NativeSelect aria-label={`What ${c.name} holds`} disabled={!mine.use} value={mine.type} onChange={(e) => edit(i, { type: e.target.value })}><NativeSelectOption value="auto">Automatic: {TYPES[c.guess].toLowerCase()}</NativeSelectOption>{Object.entries(TYPES).map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}</NativeSelect></TableCell>
            <TableCell className="max-w-72 truncate text-muted-foreground">{c.example || 'Empty'}</TableCell>
          </TableRow>
        );
      })}</TableBody>
    </Table>
  );
}

export function Import() {
  const { task, folders, side, importTo } = useApp();
  const to = side.import;
  const { items } = useInventory(to);
  const [file, setFile] = useState('');
  const [reading, setReading] = useState({ header: true, delimiter: null });
  const [look, setLook] = useState(null);
  const [columns, setColumns] = useState(null);
  const [error, setError] = useState(null);
  const [db, setDb] = useState(importTo?.db ?? '');
  const [name, setName] = useState(importTo?.name ?? '');
  const id = useId();
  const showing = task?.kind === 'import';
  useEffect(() => {
    if (!file) return undefined;
    let current = true;
    // While names are being typed, the preview waits for a short pause.
    const wait = setTimeout(() => api('import/inspect', { file, ...reading, columns: columns ?? undefined }).then((r) => {
      if (!current) return;
      setLook(r); setError(null);
      if (r.columns && !columns) setColumns(r.columns.map((c) => ({ name: c.name, type: 'auto', use: true })));
      if (!columns) setName((n) => n || r.name.trim().replace(/[\s$]+/g, '_'));
    }, (e) => { if (current) { setError(e); setLook(null); } }), columns ? 350 : 0);
    return () => { current = false; clearTimeout(wait); };
  }, [file, reading, columns]);
  if (showing) return <TaskPanel />;
  const again = () => { setLook(null); setColumns(null); setError(null); };
  const choose = (path) => { again(); setFile(path); setReading({ header: true, delimiter: null }); if (!importTo?.name) setName(''); };
  const csv = look?.type === 'csv';
  const table = csv || look?.type === 'excel';
  const there = items?.find((i) => i.db === db.trim() && i.name === name.trim());
  const dbs = [...new Set(items?.map((i) => i.db))];
  return (
    <>
      <Intro title={<>Import <span className="text-teal">a file</span></>} art="import">Turn an Excel, CSV or JSON file into documents. You'll see how they look before anything is saved.</Intro>
      <Section n="01" title="File" meta={look && (look.count != null ? plural(look.count, 'document') : size(look.size))}>
        <Busy />
        <Row>
          {file && <p className="flex min-w-0 items-center gap-3 border border-dashed border-input px-4 py-3 break-all"><FileText className="size-5 shrink-0 text-teal" aria-hidden="true" />{file}</p>}
          <PlacePicker pickFile="data" start={file || folders.export} onPick={choose}>{file ? 'Choose another file' : 'Choose a file'}</PlacePicker>
        </Row>
        {!file && <ul className="cells border" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 18rem), 1fr))' }}>{FORMATS.map(([t, d]) => <li key={t} className="grid content-start gap-2 bg-background p-5"><h3 className="font-semibold">{t}</h3><p className="text-muted-foreground">{d}</p></li>)}</ul>}
        {file && !look && !error && <Waiting>Reading the file…</Waiting>}
        <ErrorNote error={error} />
        {table && <Row className="gap-x-8">
          {look.sheets?.length > 1 && <span className="flex items-center gap-3"><label htmlFor={`${id}-sheet`}>Sheet</label><NativeSelect id={`${id}-sheet`} value={look.sheet} onChange={(e) => { again(); setReading({ ...reading, sheet: e.target.value }); }}>{look.sheets.map((s) => <NativeSelectOption key={s} value={s}>{s}</NativeSelectOption>)}</NativeSelect></span>}
          <label className="flex items-center gap-3"><Checkbox checked={reading.header} onCheckedChange={(v) => { again(); setReading({ ...reading, header: v === true }); }} />The first row has the column names</label>
          {csv && <span className="flex items-center gap-3"><label htmlFor={id}>Values are separated by</label><NativeSelect id={id} value={look.delimiter} onChange={(e) => { again(); setReading({ ...reading, delimiter: e.target.value }); }}>{SEPARATORS.map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}{!SEPARATORS.some(([v]) => v === look.delimiter) && <NativeSelectOption value={look.delimiter}>{look.delimiter}</NativeSelectOption>}</NativeSelect></span>}
        </Row>}
        {look?.oldLetters && <Note title="This file uses an older kind of text" detail={'Check that accented letters look right below. If they don\'t, save the file again as "CSV UTF-8".'} />}
      </Section>
      {look && <>
        {table && columns && <Section n="02" title="Columns" meta={`${num(columns.filter((c) => c.use).length)} of ${num(columns.length)} used`}>
          <p className="max-w-[65ch] text-muted-foreground">Rename a field, or change what it holds. A name with a dot, such as address.city, puts the value inside address. Empty cells are left out.</p>
          <Columns look={look} columns={columns} onColumns={setColumns} />
          <ErrorNote error={look.error} />
        </Section>}
        {look.docs.length > 0 && <Section n={table ? '03' : '02'} title="How they'll look" short="Preview" meta={look.count === 1 ? 'The only one' : `The first ${look.docs.length}`}>
          <ul className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 20rem), 1fr))' }}>{look.docs.map((d, i) => <li key={i} className="min-w-0"><div role="group" tabIndex={0} aria-label={`Document ${i + 1}`} className="max-h-80 overflow-auto rounded-md border bg-raised p-4">{d.length > 20000 ? <p className="text-muted-foreground">This one is too large to show here. It's imported in full.</p> : <Lines value={JSON.parse(d)} />}</div></li>)}</ul>
          <p className="text-sm text-muted-foreground">Documents without an _id get a new one.</p>
        </Section>}
      </>}
      <Section n={look ? (table ? '04' : '03') : '02'} title="Where to">
        <ServerPicker side={to} prefer="target" onSide={(s) => set({ side: { ...side, import: s } })} label="Which server should it go to?" />
        {to && <div className="grid max-w-3xl gap-5 grid-cols-2">
          <Field label="Database" list={`${id}-dbs`} value={db} onChange={(e) => setDb(e.target.value)} hint="Pick one, or type a new name to make it." />
          <Field label="Collection" list={`${id}-names`} value={name} onChange={(e) => setName(e.target.value)} hint="It's made for you if it doesn't exist." />
          <datalist id={`${id}-dbs`}>{dbs.map((d) => <option key={d} value={d} />)}</datalist>
          <datalist id={`${id}-names`}>{items?.filter((i) => i.db === db.trim() && i.type !== 'view').map((i) => <option key={i.name} value={i.name} />)}</datalist>
        </div>}
        {there && (there.type === 'view' ? <Note kind="warn" title={`${ns(there)} is a view`} detail="Nothing can be added to a view. Pick a collection." />
          : <Note title={`${ns(there)} already has ${plural(there.count ?? 0, 'document')}`} detail="The new ones are added next to them. Nothing that's there is changed or deleted, and a document whose _id is already used is left out." />)}
      </Section>
      <Bar><Act disabled={!look || Boolean(look.error) || !to || !db.trim() || !name.trim() || there?.type === 'view' || task?.status === 'running'} busy="Starting…" onError={showError} onAct={async () => { set({ task: await api('import', { side: to, file, db, name, ...reading, delimiter: look.delimiter, columns: columns ?? undefined }), importTo: { db: db.trim() } }); await poll(); }}>{look?.count != null ? `Import ${plural(look.count, 'document')}` : 'Import this file'}</Act>
        {!look ? <span className="text-sm text-muted-foreground">Choose a file first</span> : to && (!db.trim() || !name.trim()) && <span className="text-sm text-muted-foreground">Fill in a database and a collection first</span>}</Bar>
    </>
  );
}
