import { ns, num, plural, size, sum } from '@/lib/format';
import { Back, Figures, NameButton, Note, ShareBar } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

const KIND = { collection: 'Collection', view: 'View', timeseries: 'Time series' };
/** The one on _id is always there. A view has none. */
const indexes = (i) => (i.type === 'view' ? null : i.indexes + (i.type === 'collection' ? 1 : 0));

/** `full` puts the database in front of the name. */
function Collections({ list, full, total, onPick, menus }) {
  const [rows, sort] = useSort(list, { name: full ? ns : (i) => i.name, kind: (i) => KIND[i.type], count: (i) => i.count, indexes, size: (i) => (i.type === 'view' ? null : i.size) });
  return (
    <Table>
      <TableHeader><TableRow><SortHead sort={sort} by="name">Collection</SortHead><SortHead sort={sort} by="kind">Kind</SortHead><SortHead sort={sort} by="count" right>Documents</SortHead><SortHead sort={sort} by="indexes" right>Indexes</SortHead><SortHead sort={sort} by="size" right>Size</SortHead></TableRow></TableHeader>
      <TableBody>{rows.map((i) => (
        <TableRow key={ns(i)} onContextMenu={menus.collection(i)}><TableCell className="whitespace-normal"><NameButton onClick={() => onPick(ns(i))}>{full ? ns(i) : i.name}</NameButton></TableCell><TableCell className="text-muted-foreground">{KIND[i.type]}</TableCell>
          <TableCell className="text-right tabular-nums">{num(i.count)}</TableCell><TableCell className="text-right tabular-nums">{num(indexes(i))}</TableCell><TableCell className="text-right tabular-nums">{i.type === 'view' ? '–' : size(i.size)}{i.type !== 'view' && total > 0 && <ShareBar share={(i.size ?? 0) / total} className="ml-auto" />}</TableCell></TableRow>))}</TableBody>
    </Table>
  );
}
function Databases({ dbs, total, onDb, menus }) {
  const [rows, sort] = useSort(dbs, { name: (d) => d.name, collections: (d) => d.all.length, count: (d) => d.count, size: (d) => d.size });
  return (
    <Table>
      <TableHeader><TableRow><SortHead sort={sort} by="name">Name</SortHead><SortHead sort={sort} by="collections" right>Collections</SortHead><SortHead sort={sort} by="count" right>Documents</SortHead><SortHead sort={sort} by="size" right>Size</SortHead></TableRow></TableHeader>
      <TableBody>{rows.map((d) => <TableRow key={d.name} onContextMenu={menus.db(d.name)}><TableCell className="whitespace-normal"><NameButton onClick={() => onDb(d.name)}>{d.name}</NameButton></TableCell><TableCell className="text-right tabular-nums">{num(d.all.length)}</TableCell><TableCell className="text-right tabular-nums">{num(d.count)}</TableCell><TableCell className="text-right tabular-nums">{size(d.size)}{total > 0 && <ShareBar share={d.size / total} className="ml-auto" />}</TableCell></TableRow>)}</TableBody>
    </Table>
  );
}

/** What's on the server, or in one database, before a collection is picked. */
export function Overview({ items, info, db, action, onDb, onPick, menus }) {
  const list = db ? items.filter((i) => i.db === db) : items;
  const dbs = [...new Set(items.map((i) => i.db))].map((name) => { const all = items.filter((i) => i.db === name); return { name, all, count: sum(all, (i) => i.count), size: sum(all, (i) => i.size) }; }).sort((a, b) => b.size - a.size);
  const biggest = [...items].filter((i) => i.type !== 'view').sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).slice(0, 5);
  const total = sum(list, (i) => i.size);
  return (
    <div className="grid gap-5 px-6 py-5">
      <div className="grid justify-items-start gap-2">
        {db && <Back onBack={() => onDb(null)}>Back to all databases</Back>}
        <div className="flex w-full flex-wrap items-center justify-between gap-3"><h2 className="display text-3xl break-all">{db ?? info.label}</h2>{action}</div>
        {!db && <p className="text-muted-foreground">MongoDB {info.version}{info.label !== info.address && `, at ${info.address}`}</p>}
      </div>
      <Figures items={[!db && ['Databases', num(dbs.length)], ['Collections', num(list.length)], ['Documents', num(sum(list, (i) => i.count))], ['Size', size(total)]]} />
      {db ? <Collections key={db} menus={menus} list={list} total={total} onPick={onPick} /> : items.length === 0 ? <Note title="No databases here yet" detail={'Turn on "Allow changes" to make one, or connect with a user that can see your databases.'} /> : <>
        <section className="grid gap-3" aria-label="Databases"><h3 className="font-semibold">Databases</h3><Databases menus={menus} dbs={dbs} total={total} onDb={onDb} /></section>
        <section className="grid gap-3" aria-label="Largest collections"><h3 className="font-semibold">{biggest.length > 1 ? 'Largest collections' : plural(biggest.length, 'collection')}</h3><Collections menus={menus} list={biggest} full total={total} onPick={onPick} /></section>
      </>}
    </div>
  );
}
