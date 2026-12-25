import { useEffect, useId, useState } from 'react';
import { ChevronRight, Database, FileUp, LayoutGrid, Plus, RefreshCw, Table2, View } from 'lucide-react';
import { cn } from 'cn';
import { api, go, poll, tell, set, showError, useApp } from '@/lib/store';
import { ns, num, plural, sum } from '@/lib/format';
import { Act, Back, CameFrom, ErrorNote, Field, Intro, Panes, Row, Screen, Section, Segments, useWide } from '@/components/common/bits';
import { blank, Documents } from '@/components/explore/documents';
import { Aggregation, Fields, freshSteps, Indexes } from '@/components/explore/tabs';
import { Overview } from '@/components/explore/overview';
import { Rules } from '@/components/explore/rules';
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

function Tree({ items, at, move }) {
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
            <div className={cn('flex items-stretch rounded-sm', here && 'bg-muted shadow-[inset_2px_0_0_var(--to)]')}>
              <button type="button" aria-expanded={open} aria-label={`Collections in ${db}`} onClick={toggle} className="grid min-h-9 w-7 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"><ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} aria-hidden="true" /></button>
              <button type="button" aria-current={here ? 'true' : undefined} onClick={() => (here ? toggle() : move({ ns: null, db, open: new Set(at.open).add(db) }))} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 py-1 text-left font-semibold hover:bg-muted"><Database className="size-4 shrink-0 text-from" aria-hidden="true" /><span className="min-w-0 flex-1 break-all">{db}</span><span className="pr-1 text-sm font-normal text-muted-foreground tabular-nums">{list.length}<span className="sr-only"> collections</span></span></button>
            </div>
            {open && <ul>{list.map((i) => (
              <li key={i.name}><button type="button" aria-current={picked === ns(i) ? 'true' : undefined} onClick={() => move({ ns: ns(i), db: i.db })} className={cn('flex min-h-9 w-full items-center gap-2 rounded-sm py-1 pr-2 pl-6 text-left transition-colors hover:bg-muted', picked === ns(i) && 'bg-muted font-semibold shadow-[inset_2px_0_0_var(--to)]')}>
                {i.type === 'view' ? <View className="size-4 shrink-0 text-muted-foreground" aria-label="View" /> : <Table2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}<span className="min-w-0 flex-1 break-all">{i.name}</span><span className="text-sm text-muted-foreground tabular-nums">{i.count == null ? '' : num(i.count)}</span></button></li>))}</ul>}
          </div>);
      })}
      {items.length > 0 && !dbs.some((db) => items.some((i) => i.db === db && ns(i).toLowerCase().includes(find))) && <p className="text-muted-foreground">Nothing matches that name.</p>}
    </nav>
  );
}

function NewCollection({ side, db, onDone }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ db: '', name: '' });
  const [error, setError] = useState(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setError(null); setF({ db: db ?? '', name: '' }); }}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Plus aria-hidden="true" />New collection</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>New collection</DialogTitle><DialogDescription>To make a new database, type a name that isn't used yet.</DialogDescription></DialogHeader>
        <Field label="Database" value={f.db} onChange={(e) => setF({ ...f, db: e.target.value })} /><Field label="Collection" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={() => setOpen(false)}>Go back</Button><Act disabled={!f.db.trim() || !f.name.trim()} onError={setError} onAct={async () => { const made = await api('explore/collection/add', { side, ...f }); setOpen(false); tell('Collection made'); onDone(ns(made)); }}>Make it</Act></Row>
      </DialogContent>
    </Dialog>
  );
}
/** Deletes a collection, or a whole database, once its name has been typed. */
function Delete({ kind, name, path, body, onDone, children }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setTyped(''); setError(null); }}>
      <DialogTrigger asChild><Button variant="link">Delete {kind}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle className="break-all">Delete {name}?</DialogTitle><DialogDescription>{children} This can't be undone, so make a backup first if you might need them.</DialogDescription></DialogHeader>
        <Field label={`Type "${name}" to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={() => setOpen(false)}>Go back</Button><Act variant="destructive" disabled={typed !== name} onError={setError} onAct={async () => { await api(path, { ...body, confirm: typed }); setOpen(false); tell(`${kind === 'database' ? 'Database' : 'Collection'} deleted`); onDone(); }}>Delete {kind}</Act></Row>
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
  const { items: loaded, error, reload } = useInventory(side);
  const [items, setItems] = useState(null);
  const [, redraw] = useState(0);
  const wide = useWide(62);
  const lock = useId();
  // The old list stays on screen while a new one loads, so the page doesn't jump.
  useEffect(() => { if (loaded) setItems(loaded); }, [loaded]);
  const connection = app[side]?.id;
  useEffect(() => { setItems(null); }, [connection]);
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
  const inDb = items?.filter((i) => i.db === db) ?? [];
  const gone = () => { pick(null); reload(); };
  const both = app.source && app.target;
  const page = items && (item ? <Collection key={`${connection} ${picked}`} connection={connection} side={side} item={item} unlocked={unlocked} onGone={gone} onMany={reload} onDb={openDb} />
    : <Overview items={items} info={info} db={db} action={unlocked && db && <Delete key={db} kind="database" name={db} path="explore/database/remove" body={{ side, db }} onDone={gone}>{`Everything in it is deleted from ${info.label}: ${plural(inDb.length, 'collection')} and ${plural(sum(inDb, (i) => i.count), 'document')}.`}</Delete>} onDb={openDb} onPick={pick} />);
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
          {info.writable && <Button variant="ghost" size="sm" onClick={() => { set({ side: { ...app.side, import: side }, importTo: item?.type === 'collection' ? { db: item.db, name: item.name } : { db: item?.db ?? db ?? '' } }); go('import'); }}><FileUp aria-hidden="true" />Import a file</Button>}
          <Button variant="ghost" size="sm" onClick={reload}><RefreshCw aria-hidden="true" />Refresh list</Button>
          <div className="flex items-center gap-3"><label htmlFor={lock} className="font-medium">Allow changes</label><Switch id={lock} checked={unlocked} disabled={!info.writable} onCheckedChange={async (on) => { try { await api('explore/unlock', { side, on }); await poll(); tell(on ? 'Changes are allowed' : 'Changes are turned off'); } catch (e) { showError(e); } }} /></div>
        </Row>
      </div>
      {error && <div className="p-5"><ErrorNote error={error} /></div>}
      {!items && !error && <Waiting className="min-h-[calc(100vh-8rem)] content-center px-5">Looking at your databases…</Waiting>}
      {items && <Split wide={wide} label="Width of the list" list={<Tree key={connection} items={items} at={at} move={move} />}
        narrow={items.length > 0 && <div className="grid gap-2 border-b px-5 py-4"><label htmlFor={`${lock}-c`} className="font-medium">Collection</label><NativeSelect id={`${lock}-c`} value={item ? picked : ''} onChange={(e) => pick(e.target.value || null)}><NativeSelectOption value="">Overview</NativeSelectOption>{items.map((i) => <NativeSelectOption key={ns(i)} value={ns(i)}>{ns(i)}</NativeSelectOption>)}</NativeSelect></div>}>{page}</Split>}
    </Screen>
  );
}
