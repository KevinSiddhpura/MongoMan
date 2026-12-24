import { useEffect, useState } from 'react';
import { api, poll, set, showError, useApp } from '@/lib/store';
import { ns, plural, size } from '@/lib/format';
import { Act, Bar, Choices, ErrorNote, Field, Intro, Section } from '@/components/common/bits';
import { Collections } from '@/components/common/collections';
import { SaveTo } from '@/components/common/folder';
import { ServerPicker } from '@/components/connections/server';
import { Busy, TaskPanel } from '@/components/tasks/task';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Checkbox } from '@/components/ui/checkbox';
import { Waiting } from '@/components/common/pixels';
import { useInventory } from '@/lib/inventory';

export function Export() {
  const { task, folders, side } = useApp();
  const from = side.export;
  const { items, error } = useInventory(from);
  const [selected, setSelected] = useState(new Set());
  const [o, setO] = useState({ format: 'csv', folder: '', gzip: false, exact: false, filter: '', limit: '' });
  const edit = (patch) => setO({ ...o, ...patch });
  useEffect(() => setSelected(new Set()), [items]);
  if (task?.kind === 'export') return <TaskPanel />;
  const one = selected.size === 1;
  return (
    <>
      <Intro title={<>Export <span className="text-rose">to files</span></>} art="export">Each collection becomes its own file, inside a new folder. Your server is only read.</Intro>
      <Section n="01" title="Server"><Busy /><ServerPicker side={from} onSide={(s) => set({ side: { ...side, export: s } })} label="Which server is the data on?" /></Section>
      {from && <>
        <Section n="02" title="Collections"><ErrorNote error={error} />{!items && !error && <Waiting>Looking at your databases…</Waiting>}{items && <Collections items={items} selected={selected} onSelected={setSelected} />}</Section>
        <Section n="03" title="Format">
          <Choices label="What will you use the files for?" value={o.format} onChange={(format) => edit({ format })} options={[
            { value: 'csv', title: 'A spreadsheet (CSV)', text: 'Opens in Excel, Numbers and Google Sheets. One column for every field.' },
            { value: 'json', title: 'Another program (JSON)', text: 'One list of documents per file. Works almost everywhere.' },
            { value: 'jsonl', title: 'Large data (JSON Lines)', text: 'One document per line. Best for big collections and scripts.' },
            { value: 'bson', title: 'MongoDB tools (BSON)', text: 'Exact copies with their indexes, for the mongorestore tool.' }]} />
          <SaveTo folder={o.folder} fallback={folders.export} onPick={(folder) => edit({ folder })} />
          <Accordion type="single" collapsible className="border-y"><AccordionItem value="more"><AccordionTrigger>More options</AccordionTrigger><AccordionContent className="grid gap-5 px-1 pt-1">
            <label className="flex items-center gap-3"><Checkbox checked={o.gzip} onCheckedChange={(v) => edit({ gzip: v === true })} />Compress the files (.gz)</label>
            {['json', 'jsonl'].includes(o.format) && <label className="flex items-center gap-3"><Checkbox checked={o.exact} onCheckedChange={(v) => edit({ exact: v === true })} />Write out every data type, so nothing is lost if you import it into MongoDB again</label>}
            <Field className="max-w-xs" label="Most documents per collection" inputMode="numeric" placeholder="All of them" value={o.limit} onChange={(e) => edit({ limit: e.target.value.replace(/\D/g, '') })} />
            <Field className="max-w-xl" label="Only matching documents" disabled={!one} placeholder={'{"city": "Pune"}'} hint={one ? 'A MongoDB filter, written as JSON. Leave it empty for everything.' : 'Select exactly one collection to use a filter.'} value={one ? o.filter : ''} onChange={(e) => edit({ filter: e.target.value })} />
          </AccordionContent></AccordionItem></Accordion>
        </Section>
        <Bar>
          <Act disabled={!selected.size || task?.status === 'running'} busy="Starting…" onError={showError} onAct={async () => { set({ task: await api('export', { ...o, filter: one ? o.filter : '', side: from, items: [...selected] }) }); await poll(); }}>{selected.size ? `Export ${plural(selected.size, 'collection')}` : 'Select a collection first'}</Act>
          {items && selected.size > 0 && <span className="text-sm text-muted-foreground">About {size(items.filter((i) => selected.has(ns(i))).reduce((n, i) => n + (i.size ?? 0), 0))} on the server</span>}
        </Bar>
      </>}
    </>
  );
}
