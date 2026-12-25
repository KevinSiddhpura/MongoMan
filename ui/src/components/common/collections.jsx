import { useState } from 'react';
import { ns, plural, size, sum } from '@/lib/format';
import { NameAs, Row } from '@/components/common/bits';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';

const KIND = { view: ' (view)', timeseries: ' (time series)' };
/** Databases and collections to tick. Pass onRename to let databases be renamed. */
export function Collections({ items, selected, onSelected, rename, onRename }) {
  const [filter, setFilter] = useState('');
  const text = filter.trim().toLowerCase();
  const dbs = [...new Set(items.map((i) => i.db))];
  const [open, setOpen] = useState([]);
  const chosen = items.filter((i) => selected.has(ns(i)));
  const toggle = (list, on) => { const next = new Set(selected); for (const i of list) on ? next.add(ns(i)) : next.delete(ns(i)); onSelected(next); };
  const shownDbs = dbs.map((db) => { const all = items.filter((i) => i.db === db); return { db, all, shown: all.filter((i) => ns(i).toLowerCase().includes(text)) }; }).filter((d) => d.shown.length);
  return (
    <div className="grid gap-3">
      <Row className="justify-between">
        <p role="status" className="font-medium">{chosen.length ? `${plural(chosen.length, 'collection')} selected, ${plural(sum(chosen, (i) => i.count), 'document')}, ${size(sum(chosen, (i) => i.size))}` : 'Nothing selected yet'}</p>
        <Row className="gap-6"><Button variant="link" onClick={() => onSelected(new Set(items.map(ns)))}>Select all</Button><Button variant="link" onClick={() => onSelected(new Set())}>Select none</Button></Row>
      </Row>
      <Input type="search" aria-label="Find a database or collection" placeholder="Find a database or collection" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <Accordion type="multiple" value={text ? shownDbs.map((d) => d.db) : open} onValueChange={(v) => { if (!text) setOpen(v); }} className="border">
        {shownDbs.map(({ db, all, shown }) => {
          const on = all.filter((i) => selected.has(ns(i))).length;
          return (
            <AccordionItem key={db} value={db}>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3">
                <label className="flex min-w-0 items-start gap-3"><Checkbox className="mt-1" checked={on === all.length ? true : on ? 'indeterminate' : false} onCheckedChange={(v) => toggle(all, v !== false)} />
                  <span className="min-w-0"><span className="block font-semibold break-all">{db}</span><span className="block text-sm text-muted-foreground">{on} of {plural(all.length, 'collection')}, {size(sum(all, (i) => i.size))}</span></span></label>
                {onRename && <NameAs label="Name on target" value={rename[db] ?? db} onChange={(name) => onRename({ ...rename, [db]: name })} />}
              </div>
              <AccordionTrigger className="min-h-9 px-4 py-1.5 text-sm font-normal text-muted-foreground">Pick single collections<span className="sr-only"> in {db}</span></AccordionTrigger>
              <AccordionContent className="pb-0">
                {shown.map((i) => (
                  <label key={i.name} className="flex items-center gap-3 border-t px-4 py-2 transition-colors hover:bg-muted"><Checkbox checked={selected.has(ns(i))} onCheckedChange={(v) => toggle([i], v === true)} />
                    <span className="min-w-0 flex-1 break-all">{i.name}<span className="text-muted-foreground">{KIND[i.type]}</span></span>
                    <span className="text-right text-sm text-muted-foreground tabular-nums">{i.type === 'view' ? '' : `${i.count == null ? '' : plural(i.count, 'document')} ${size(i.size)}`}</span></label>
                ))}
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
      {!shownDbs.length && <p className="text-muted-foreground">{items.length ? 'Nothing matches that name.' : 'This server has no databases you can see.'}</p>}
    </div>
  );
}
