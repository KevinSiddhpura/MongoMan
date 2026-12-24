import { ArrowLeft } from 'lucide-react';
import { ns, num, plural, size, sum } from '@/lib/format';
import { Figures, Note } from '@/components/common/bits';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const KIND = { collection: 'Collection', view: 'View', timeseries: 'Time series' };
const Name = ({ children, ...props }) => <button type="button" className="min-h-8 text-left font-medium break-all underline decoration-border underline-offset-4 hover:decoration-foreground" {...props}>{children}</button>;
const Bar = ({ share }) => <span aria-hidden="true" className="mt-1 ml-auto block h-1 w-20 bg-muted"><span className="block h-full bg-from" style={{ width: `${Math.max(share * 100, share ? 2 : 0)}%` }} /></span>;

/** What's on the server, or in one database, before a collection is picked. */
export function Overview({ items, info, db, action, onDb, onPick }) {
  const list = db ? items.filter((i) => i.db === db) : items;
  const dbs = [...new Set(items.map((i) => i.db))].map((name) => { const all = items.filter((i) => i.db === name); return { name, all, size: sum(all, (i) => i.size) }; }).sort((a, b) => b.size - a.size);
  const biggest = [...items].filter((i) => i.type !== 'view').sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).slice(0, 5);
  const total = sum(list, (i) => i.size);
  const rows = (some, full) => (
    <Table>
      <TableHeader><TableRow><TableHead>Collection</TableHead><TableHead>Kind</TableHead><TableHead className="text-right">Documents</TableHead><TableHead className="text-right">Indexes</TableHead><TableHead className="text-right">Size</TableHead></TableRow></TableHeader>
      <TableBody>{some.map((i) => (
        <TableRow key={ns(i)}><TableCell className="whitespace-normal"><Name onClick={() => onPick(ns(i))}>{full ? ns(i) : i.name}</Name></TableCell><TableCell className="text-muted-foreground">{KIND[i.type]}</TableCell>
          <TableCell className="text-right tabular-nums">{i.count == null ? '–' : num(i.count)}</TableCell><TableCell className="text-right tabular-nums">{i.type === 'view' ? '–' : num(i.indexes + (i.type === 'collection' ? 1 : 0)) /* the one on _id is always there */}</TableCell><TableCell className="text-right tabular-nums">{i.type === 'view' ? '–' : size(i.size)}{i.type !== 'view' && total > 0 && <Bar share={(i.size ?? 0) / total} />}</TableCell></TableRow>))}</TableBody>
    </Table>
  );
  return (
    <div className="grid gap-8 py-8 px-8">
      <div className="grid justify-items-start gap-2">
        {db && <Button variant="link" onClick={() => onDb(null)}><ArrowLeft aria-hidden="true" />All databases</Button>}
        <div className="flex w-full flex-wrap items-center justify-between gap-3"><h2 className="display text-3xl break-all">{db ?? info.label}</h2>{action}</div>
        {!db && <p className="text-muted-foreground">MongoDB {info.version}{info.label !== info.address && `, at ${info.address}`}</p>}
      </div>
      <Figures items={[!db && ['Databases', num(dbs.length)], ['Collections', num(list.length)], ['Documents', num(sum(list, (i) => i.count))], ['Size', size(total)]]} />
      {db ? rows(list) : items.length === 0 ? <Note title="No databases here yet" detail={'Turn on "Allow changes" to make one, or connect with a user that can see your databases.'} /> : <>
        <section className="grid gap-3" aria-label="Databases"><h3 className="font-semibold">Databases</h3>
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead className="text-right">Collections</TableHead><TableHead className="text-right">Documents</TableHead><TableHead className="text-right">Size</TableHead></TableRow></TableHeader>
            <TableBody>{dbs.map((d) => <TableRow key={d.name}><TableCell className="whitespace-normal"><Name onClick={() => onDb(d.name)}>{d.name}</Name></TableCell><TableCell className="text-right tabular-nums">{num(d.all.length)}</TableCell><TableCell className="text-right tabular-nums">{num(sum(d.all, (i) => i.count))}</TableCell><TableCell className="text-right tabular-nums">{size(d.size)}{total > 0 && <Bar share={d.size / total} />}</TableCell></TableRow>)}</TableBody>
          </Table></section>
        <section className="grid gap-3" aria-label="Largest collections"><h3 className="font-semibold">{biggest.length > 1 ? 'Largest collections' : plural(biggest.length, 'collection')}</h3>{rows(biggest, true)}</section>
      </>}
    </div>
  );
}
