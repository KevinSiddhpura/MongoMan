import { useId, useState } from 'react';
import { ChevronRight, Database, FileUp, LayoutGrid, List, ListTree, Plus, RefreshCw, ShieldCheck, Table2, Trash2, View, Workflow } from 'lucide-react';
import { cn } from 'cn';
import { api, go, poll, tell, set, showError, useApp } from '@/lib/store';
import { ns, num, plural, sum } from '@/lib/format';
import { Act, Back, CameFrom, ErrorNote, Field, Intro, Panes, Row, Screen, Section, Segments, useWide } from '@/components/common/bits';
import { blank, Documents } from '@/components/explore/documents';
import { Aggregation, Fields, freshSteps, Indexes } from '@/components/explore/tabs';
import { Overview } from '@/components/explore/overview';
import { Rules } from '@/components/explore/rules';
import { copyItem, offer } from '@/components/common/right-click';
import { Split } from '@/components/common/split';
import { ServerPicker } from '@/components/connections/picker';
import { Switcher } from '@/components/connections/switcher';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useInventory } from '@/lib/inventory';
import { kept, place } from '@/lib/places';

function Tree({ items, at, move, menus }) {
  const picked = at.ns;
  const [text, setText] = useState('');
  const find = text.trim().toLowerCase();
  const dbs = [...new Set(items.map((i) => i.db))];
  return (
    <nav aria-label="Databases and collections" className="grid content-start gap-3">
      <Input type="search" aria-label="Find a collection" placeholder="Find a collection" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" aria-current={!picked && !at.db ? 'true' : undefined} onClick={() => move({ ns: null, db: null })} className={cn('flex min-h-9 items-center gap-2 rounded-sm px-1 text-left font-medium hover:bg-muted', !picked && !at.db && 'bg-muted')}><LayoutGrid className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />Overview</button>
      {dbs.map((db) => {
        const list = items.filter((i) => i.db === db && ns(i).toLowerCase().includes(find));
        const open = Boolean(find) || at.open.has(db);
        const here = !picked && at.db === db;
        const toggle = () => { const next = new Set(at.open); if (!next.delete(db)) next.add(db); move({ open: next }); };
        return list.length > 0 && (
          <div key={db}>
            <div onContextMenu={menus.db(db)} className={cn('flex items-stretch rounded-sm', here && 'bg-muted shadow-[inset_2px_0_0_var(--to)]')}>
              <button type="button" aria-expanded={open} aria-label={`Collections in ${db}`} onClick={toggle} className="grid min-h-9 w-7 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"><ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} aria-hidden="true" /></button>
              <button type="button" aria-current={here ? 'true' : undefined} onClick={() => (here ? toggle() : move({ ns: null, db, open: new Set(at.open).add(db) }))} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 py-1 text-left font-semibold hover:bg-muted"><Database className="size-4 shrink-0 text-from" aria-hidden="true" /><span className="min-w-0 flex-1 break-all">{db}</span><span className="pr-1 text-sm font-normal text-muted-foreground tabular-nums">{list.length}<span className="sr-only"> collections</span></span></button>
            </div>
            {open && <ul>{list.map((i) => (
              <li key={i.name} onContextMenu={menus.collection(i)}><button type="button" aria-current={picked === ns(i) ? 'true' : undefined} onClick={() => move({ ns: ns(i), db: i.db })} className={cn('flex min-h-9 w-full items-center gap-2 rounded-sm py-1 pr-2 pl-6 text-left transition-colors hover:bg-muted', picked === ns(i) && 'bg-muted font-semibold shadow-[inset_2px_0_0_var(--to)]')}>
                {i.type === 'view' ? <View className="size-4 shrink-0 text-muted-foreground" aria-label="View" /> : <Table2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}<span className="min-w-0 flex-1 break-all">{i.name}</span><span className="text-sm text-muted-foreground tabular-nums">{i.count == null ? '' : num(i.count)}</span></button></li>))}</ul>}
          </div>);
      })}
      {items.length > 0 && !dbs.some((db) => items.some((i) => i.db === db && ns(i).toLowerCase().includes(find))) && <p className="text-muted-foreground">Nothing matches that name.</p>}
    </nav>
  );
}

/** With `onClose` it's open from the start and has no button of its own. */
function NewCollection({ side, db, onDone, onClose }) {
  const [open, setOpen] = useState(Boolean(onClose));
  const shut = () => { setOpen(false); onClose?.(); };
  const [f, setF] = useState({ db: db ?? '', name: '' });
  const [error, setError] = useState(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setError(null); setF({ db: db ?? '', name: '' }); if (!o) onClose?.(); }}>
      {!onClose && <DialogTrigger asChild><Button variant="outline" size="sm"><Plus aria-hidden="true" />New collection</Button></DialogTrigger>}
      <DialogContent>
        <DialogHeader><DialogTitle>New collection</DialogTitle><DialogDescription>To make a new database, type a name that isn't used yet.</DialogDescription></DialogHeader>
        <Field label="Database" value={f.db} onChange={(e) => setF({ ...f, db: e.target.value })} /><Field label="Collection" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={shut}>Go back</Button><Act disabled={!f.db.trim() || !f.name.trim()} onError={setError} onAct={async () => { const made = await api('explore/collection/add', { side, ...f }); shut(); tell('Collection made'); onDone(ns(made)); }}>Make it</Act></Row>
      </DialogContent>
    </Dialog>
  );
}
/** Deletes a collection, or a whole database, once its name has been typed. With `onClose` it's open from the start and has no button of its own. */
function Delete({ kind, name, path, body, onDone, onClose, children }) {
  const [open, setOpen] = useState(Boolean(onClose));
  const shut = () => { setOpen(false); onClose?.(); };
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setTyped(''); setError(null); if (!o) onClose?.(); }}>
      {!onClose && <DialogTrigger asChild><Button variant="link">Delete {kind}</Button></DialogTrigger>}
      <DialogContent>
        <DialogHeader><DialogTitle className="break-all">Delete {name}?</DialogTitle><DialogDescription>{children} This can't be undone, so make a backup first if you might need them.</DialogDescription></DialogHeader>
        <Field label={`Type "${name}" to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={shut}>Go back</Button><Act variant="destructive" disabled={typed !== name} onError={setError} onAct={async () => { await api(path, { ...body, confirm: typed }); shut(); tell(`${kind === 'database' ? 'Database' : 'Collection'} deleted`); onDone(); }}>Delete {kind}</Act></Row>
      </DialogContent>
    </Dialog>
  );
}

function Collection({ connection, side, item, unlocked, onGone, onMany, onDb }) {
  const id = ns(item);
  const where = { side, db: item.db, name: item.name };
  const memory = `${connection} ${id}`;
  const [picked, setTab] = useState(kept.tab);
  const [q, setQ] = useState(kept.q[memory] ?? blank());
  const [steps, setSteps] = useState(kept.steps[memory] ?? freshSteps());
  const canChange = item.type === 'collection';
  const tab = !canChange && ['indexes', 'rules'].includes(picked) ? 'documents' : picked; // A view has neither.
  const shared = { where, canChange, unlocked };
  return (
    <Tabs value={tab} onValueChange={(t) => { kept.tab = t; setTab(t); }} className="gap-0">
      <div className="grid gap-1 border-b px-5 py-3">
        <Row className="gap-x-2"><Back onBack={() => onDb(item.db)}>Back to {item.db}</Back><Button variant="ghost" size="sm" onClick={() => onDb(null)}>All databases</Button></Row>
        <Row className="justify-between gap-x-8"><h2 className="display text-2xl break-all">{item.name}</h2><TabsList><TabsTrigger value="documents">Documents</TabsTrigger><TabsTrigger value="fields">Fields</TabsTrigger>{canChange && <><TabsTrigger value="indexes">Indexes</TabsTrigger><TabsTrigger value="rules">Rules</TabsTrigger></>}<TabsTrigger value="aggregation">Aggregation</TabsTrigger></TabsList>{unlocked && item.type !== 'timeseries' && <Delete kind="collection" name={item.name} path="explore/collection/remove" body={where} onDone={onGone}>All its documents and indexes are deleted from {item.db}.</Delete>}</Row>
        {!canChange && <p className="text-muted-foreground">{item.type === 'view' ? 'This is a view: a saved search on another collection. It can be read but not changed.' : 'This is a time-series collection. It can be read here but not changed.'}</p>}
      </div>
      <TabsContent value="documents"><Documents {...shared} type={item.type} onMany={onMany} q={q} setQ={(next) => { kept.q[memory] = next; setQ(next); }} /></TabsContent>
      <TabsContent value="fields"><Fields {...shared} /></TabsContent>
      {canChange && <><TabsContent value="indexes"><Indexes {...shared} /></TabsContent><TabsContent value="rules"><Rules {...shared} /></TabsContent></>}
      <TabsContent value="aggregation"><Aggregation {...shared} steps={steps} setSteps={(next) => { kept.steps[memory] = next; setSteps(next); }} /></TabsContent>
    </Tabs>
  );
}

export function Explore() {
  const app = useApp();
  const side = app[app.side.explore] ? app.side.explore : ['source', 'target'].find((s) => app[s]);
  const onSide = (s) => set({ side: { ...app.side, explore: s } });
  const { items, error, loading, reload } = useInventory(side);
  const [, redraw] = useState(0);
  const [doing, setDoing] = useState(null); // A dialog that a right-click opened.
  const wide = useWide(62);
  const lock = useId();
  const connection = app[side]?.id;
  const at = place(app[side]?.saved ?? connection); // A saved one opens where you left it.
  const move = (patch) => { Object.assign(at, patch); redraw((n) => n + 1); };
  // Opens the database in the list too, so you can see where you are.
  const pick = (id) => { const db = id?.slice(0, id.indexOf('.')) ?? null; move({ ns: id, db, ...(db ? { open: new Set(at.open).add(db) } : {}) }); };
  const openDb = (db) => move({ ns: null, db, ...(db ? { open: new Set(at.open).add(db) } : {}) });
  const picked = at.ns;
  if (!side) return (
    <Screen>
      <Intro title={<>Explore <span className="text-from">your data</span></>} art="explore">Search your documents, see what's in each field, and manage indexes. Nothing is changed unless you allow it.</Intro>
      <Panes><Section title="Server"><ServerPicker side={side} onSide={onSide} label="Which server do you want to look at?" /></Section></Panes>
    </Screen>
  );
  const info = app[side];
  const unlocked = Boolean(app.unlocked?.[side]);
  const item = items?.find((i) => ns(i) === picked);
  const db = items?.some((i) => i.db === at.db) ? at.db : null;
  /** After deleting something. What's open stays open, unless that was it. */
  const gone = (was) => { if (was) pick(null); reload(); };
  const importTo = (to) => { set({ side: { ...app.side, import: side }, importTo: to }); go('import'); };
  const deleting = { // The same, whether it's from a button or from a right-click.
    database: (name) => { const all = items.filter((i) => i.db === name); return { kind: 'database', name, path: 'explore/database/remove', body: { side, db: name }, onDone: () => gone(at.db === name), children: `Everything in it is deleted from ${info.label}: ${plural(all.length, 'collection')} and ${plural(sum(all, (i) => i.count), 'document')}.` }; },
    collection: (i) => ({ kind: 'collection', name: i.name, path: 'explore/collection/remove', body: { side, db: i.db, name: i.name }, onDone: () => gone(picked === ns(i)), children: `All its documents and indexes are deleted from ${i.db}.` }),
  };
  const openTab = (i, tab) => { kept.tab = tab; move({ ns: ns(i), db: i.db, open: new Set(at.open).add(i.db), turn: (at.turn ?? 0) + 1 }); };
  const menus = {
    db: (name) => offer(() => [
      { label: 'Open', Icon: Database, run: () => openDb(name) }, copyItem('Copy name', name, 'Name copied'), null,
      ...(unlocked ? [{ label: 'New collection', Icon: Plus, run: () => setDoing({ add: name }) }] : []), ...(info.writable ? [{ label: 'Import a file', Icon: FileUp, run: () => importTo({ db: name }) }] : []), null,
      ...(unlocked ? [{ label: 'Delete database', Icon: Trash2, danger: true, run: () => setDoing({ remove: deleting.database(name) }) }] : []),
    ]),
    collection: (i) => offer(() => [
      { label: 'Documents', Icon: Table2, run: () => openTab(i, 'documents') }, { label: 'Fields', Icon: List, run: () => openTab(i, 'fields') },
      ...(i.type === 'collection' ? [{ label: 'Indexes', Icon: ListTree, run: () => openTab(i, 'indexes') }, { label: 'Rules', Icon: ShieldCheck, run: () => openTab(i, 'rules') }] : []), { label: 'Aggregation', Icon: Workflow, run: () => openTab(i, 'aggregation') }, null,
      copyItem('Copy name', ns(i), 'Name copied'), ...(info.writable && i.type === 'collection' ? [{ label: 'Import a file', Icon: FileUp, run: () => importTo({ db: i.db, name: i.name }) }] : []), null,
      ...(unlocked && i.type !== 'timeseries' ? [{ label: 'Delete collection', Icon: Trash2, danger: true, run: () => setDoing({ remove: deleting.collection(i) }) }] : []),
    ]),
  };
  const both = app.source && app.target;
  const page = items && (picked && !item && loading ? <Waiting className="min-h-80 content-center px-5">Looking for {picked}…</Waiting> // It may be new, such as after an import.
    : item ? <Collection key={`${connection} ${picked} ${at.turn ?? 0}`} connection={connection} side={side} item={item} unlocked={unlocked} onGone={() => gone(true)} onMany={reload} onDb={openDb} />
    : <Overview menus={menus} items={items} info={info} db={db} action={unlocked && db && <Delete key={db} {...deleting.database(db)} />} onDb={openDb} onPick={pick} />);
  return (
    <Screen>
      <h1 className="sr-only">Explore your data</h1>
      <div className={cn('flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b px-5 py-2', unlocked && 'bg-raised shadow-[inset_0_2px_0_var(--warn)]')}>
        <Row>
          <CameFrom />
          {both ? <Segments label="Server" value={side} onChange={onSide} options={['source', 'target'].map((s) => [s, app[s].label])} /> : <span className="font-semibold break-all">{info.label}</span>}
          <Switcher side={side} onSide={onSide} />
        </Row>
        <Row className="gap-x-5">
          {unlocked && <NewCollection side={side} db={item?.db ?? db} onDone={(id) => { pick(id); reload(); }} />}
          {info.writable && <Button variant="ghost" size="sm" onClick={() => importTo(item?.type === 'collection' ? { db: item.db, name: item.name } : { db: item?.db ?? db ?? '' })}><FileUp aria-hidden="true" />Import a file</Button>}
          <Button variant="ghost" size="sm" onClick={reload}><RefreshCw aria-hidden="true" />Refresh list</Button>
          <div className="flex items-center gap-3"><label htmlFor={lock} className="font-medium">Allow changes</label><Switch id={lock} checked={unlocked} disabled={!info.writable} onCheckedChange={async (on) => { try { await api('explore/unlock', { side, on }); await poll(); tell(on ? 'Changes are allowed' : 'Changes are turned off'); } catch (e) { showError(e); } }} /></div>
        </Row>
      </div>
      {error && <div className="p-5"><ErrorNote error={error} /></div>}
      {!items && !error && <Waiting className="min-h-[calc(100vh-8rem)] content-center px-5">Looking at your databases…</Waiting>}
      {items && <Split wide={wide} label="Width of the list" list={<Tree key={connection} items={items} at={at} move={move} menus={menus} />}
        narrow={items.length > 0 && <div className="grid gap-2 border-b px-5 py-4"><label htmlFor={`${lock}-c`} className="font-medium">Collection</label><NativeSelect id={`${lock}-c`} value={item ? picked : ''} onChange={(e) => pick(e.target.value || null)}><NativeSelectOption value="">Overview</NativeSelectOption>{items.map((i) => <NativeSelectOption key={ns(i)} value={ns(i)}>{ns(i)}</NativeSelectOption>)}</NativeSelect></div>}>{page}</Split>}
      {doing?.add && <NewCollection side={side} db={doing.add} onDone={(id) => { pick(id); reload(); }} onClose={() => setDoing(null)} />}
      {doing?.remove && <Delete {...doing.remove} onClose={() => setDoing(null)} />}
    </Screen>
  );
}
