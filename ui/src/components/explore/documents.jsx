import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, CopyPlus, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { api, ask, say, tell, showError } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { Act, ErrorNote, Note, Row, Segments } from '@/components/common/bits';
import { copyItem, offer } from '@/components/common/right-click';
import { SortHead, useSort } from '@/components/common/sort';
import { nextSort } from '@/lib/sort';
import { isInside, isShortcut, press } from '@/lib/keys';
import { change as setSetting, useSettings } from '@/lib/settings';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BulkDialog, BulkPanel } from './bulk';
import { inWords, isEmpty, NO_VALUE, OPS, SearchMenu, useSearches } from './searches';
import { Code } from './code';
import { ExportResults } from './export';
import { Stop } from './stop';
import { COLOUR, describe, Lines, names, single, sortValue } from './value';

const line = () => ({ key: Math.random(), field: '', op: 'is', value: '' });
export const blank = () => ({ mode: 'form', rules: [line()], any: 'all', filter: '', fields: '', sort: '', down: 'up', sortText: '', limit: '20', skip: 0 });
/** Puts a saved search back in the form. */
const refill = (query, limit) => { const q = { ...blank(), ...query, limit }; return { ...q, rules: q.rules.length ? q.rules.map((r) => ({ ...line(), ...r })) : [line()] }; };
const toQuery = (q) => ({ ...(q.mode === 'form' ? { rules: q.rules, any: q.any === 'any', sort: q.sort.trim(), down: q.down === 'down' } : { filter: q.filter, fields: q.fields, sortText: q.sortText }), limit: q.limit, skip: q.skip });
/** Only what decides which documents match, without the order or the page. */
const justSearch = (q) => { const { rules, any, filter } = toQuery(q); return { rules, any, filter }; };
/** The column a search is sorted by, or null when it's something a single column can't show. */
function sortOf(q) {
  if (q.mode === 'form') return q.sort.trim() ? { key: q.sort.trim(), down: q.down === 'down' } : null;
  const [, quoted, plain, way] = q.sortText.trim().match(/^\{\s*(?:("(?:[^"\\]|\\.)*")|(\w+))\s*:\s*(-?1)\s*,?\s*\}$/) ?? [];
  try { return way ? { key: plain ?? JSON.parse(quoted), down: way === '-1' } : null; } catch { return null; }
}
const withSort = (q, next) => ({ ...q, skip: 0, ...(q.mode === 'form' ? { sort: next?.key ?? '', down: next?.down ? 'down' : 'up' } : { sortText: next ? `{ ${/^[a-z_]\w*$/i.test(next.key) ? next.key : JSON.stringify(next.key)}: ${next.down ? -1 : 1} }` : '' }) });
/** MongoDB reads a dot as "inside of", and $ as a command, so it can't sort by a field with such a name. */
const canSort = (field) => field !== '' && !field.includes('.') && !field.startsWith('$') && field === field.trim();
const found = (q) => { const only = { ...q, sort: '', sortText: '', fields: '' }; return isEmpty('find', only) ? null : inWords('find', only); };

const SMALL = 'min-h-[calc(var(--control)-.75rem)] py-0';
/** `menu` is the button with saved searches. */
function Search({ q, edit, known, menu, onSearch }) {
  const list = useId();
  const form = q.mode === 'form';
  const rule = (i, patch) => edit({ rules: q.rules.map((r, n) => (n === i ? { ...r, ...patch } : r)) });
  return (
    <form className="grid gap-2 border-b px-5 py-2.5" onSubmit={(e) => { e.preventDefault(); if (isInside(e)) onSearch(); }} onKeyDown={(e) => { if (isShortcut(e, 'enter')) { e.preventDefault(); onSearch(); } }} aria-label="Search">
      <datalist id={list}>{known.map((k) => <option key={k} value={k} />)}</datalist>
      <div className="flex items-start gap-2">
        {form ? <ul className="grid min-w-0 flex-1 gap-2">{q.rules.map((r, i) => (
          <li key={r.key} role="group" aria-label={`Condition ${i + 1}`} className="flex flex-wrap items-center gap-2">
            <Input list={list} className="w-52 flex-none" aria-label="Field" placeholder="Field, such as city" autoComplete="off" spellCheck={false} value={r.field} onChange={(e) => rule(i, { field: e.target.value })} />
            <NativeSelect aria-label="How to compare" value={r.op} onChange={(e) => rule(i, { op: e.target.value })}>{OPS.map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}</NativeSelect>
            {!NO_VALUE.includes(r.op) && <Input className="w-40 flex-1" aria-label="Value" placeholder="Value" autoComplete="off" spellCheck={false} value={r.value} onChange={(e) => rule(i, { value: e.target.value })} />}
            {q.rules.length > 1 && <Button type="button" variant="ghost" size="icon" aria-label={`Remove condition ${i + 1}`} onClick={() => edit({ rules: q.rules.filter((_, n) => n !== i) })}><X aria-hidden="true" /></Button>}
          </li>))}</ul>
          : <div className="grid min-w-0 flex-1 grid-cols-3 gap-4"><Code label="Filter" placeholder={'{ total: { $gt: 100 } }'} value={q.filter} onChange={(e) => edit({ filter: e.target.value })} /><Code label="Sort" placeholder="{ total: -1 }" value={q.sortText} onChange={(e) => edit({ sortText: e.target.value })} /><Code label="Only these fields" placeholder="{ name: 1 }" value={q.fields} onChange={(e) => edit({ fields: e.target.value })} /></div>}
        <Button type="button" variant="outline" onClick={() => onSearch({ ...blank(), mode: q.mode, limit: q.limit })}>Clear</Button><Button type="submit" title="Ctrl+Enter" aria-keyshortcuts="Control+Enter">Search</Button>
      </div>
      <Row className="gap-x-5 gap-y-2">
        {form && <><Button type="button" size="sm" variant="link" onClick={() => edit({ rules: [...q.rules, line()] })}><Plus aria-hidden="true" />Add a condition</Button>
          {q.rules.length > 1 && <Segments label="Which conditions must match" value={q.any} onChange={(any) => edit({ any })} options={[['all', 'Match all'], ['any', 'Match any']]} />}
          <div className="flex items-center gap-2 text-sm"><Label htmlFor={`${list}-sort`}>Sort by</Label><Input id={`${list}-sort`} list={list} className={`w-32 ${SMALL}`} placeholder="Any order" autoComplete="off" value={q.sort} onChange={(e) => edit({ sort: e.target.value })} />
            <NativeSelect aria-label="Sort direction" className={SMALL} value={q.down} onChange={(e) => edit({ down: e.target.value })}><NativeSelectOption value="up">Low to high</NativeSelectOption><NativeSelectOption value="down">High to low</NativeSelectOption></NativeSelect></div></>}
        <Row className="ml-auto gap-x-5"><Button type="button" size="sm" variant="link" onClick={() => edit({ mode: form ? 'code' : 'form' })}>{form ? 'Write a MongoDB filter' : 'Use the simple search'}</Button>{menu}</Row>
      </Row>
    </form>
  );
}

/** Edits or adds a document as text. */
function Editor({ start, title, about, action, onSave, onClose }) {
  const [text, setText] = useState(start);
  const [error, setError] = useState(null);
  const save = useRef(null);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) { if (text === start) onClose(); else ask('Throw away your changes?', 'What you typed isn\'t saved yet.', 'Throw away', onClose, true); } }}>
      <DialogContent className="max-w-3xl" onKeyDown={(e) => press(save, e, 's', 'enter')}>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{about}</DialogDescription></DialogHeader>
        <Code label="Document" className="max-h-[48vh] min-h-60 resize-y" value={text} onChange={(e) => setText(e.target.value)} hint={'Put text in quotes. Dates look like { "$date": "2026-01-31T00:00:00Z" }.'} />
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={() => (text === start ? onClose() : ask('Throw away your changes?', 'What you typed isn\'t saved yet.', 'Throw away', onClose, true))}>Go back</Button><Act ref={save} title="Ctrl+S" aria-keyshortcuts="Control+S Control+Enter" busy="Saving…" onError={setError} onAct={async () => { setError(null); await onSave(text); }}>{action}</Act></Row>
      </DialogContent>
    </Dialog>
  );
}

export function Doc({ doc, where, onChange, onEdit, onCopy, onDelete, canChange, n }) {
  const [full, setFull] = useState(doc);
  useEffect(() => setFull(doc), [doc]);
  // Kept while the search above is being typed in, so a page of large documents doesn't slow that down.
  const [value, lines] = useMemo(() => { const v = full.text && JSON.parse(full.text); return [v, v && <Lines value={v} />]; }, [full.text]);
  const id = value && '_id' in value ? single(value._id)?.[1] : null;
  const label = id ?? `number ${n}`;
  const tool = (name, Icon, run) => <Button size="sm" variant="ghost" aria-label={`${name} document ${label}`} onClick={run}><Icon aria-hidden="true" />{name}</Button>;
  const tools = (
    <Row className="-mr-3.5 gap-1">
      {tool('Copy', Copy, () => navigator.clipboard.writeText(full.text).then(() => tell('Document copied'), () => showError({ title: 'The browser didn\'t allow copying' })))}
      {canChange && full.editable && tool('Edit', Pencil, () => onEdit(full))}
      {canChange && full.editable && tool('Duplicate', CopyPlus, () => onCopy(full))}
      {canChange && full.id && tool('Delete', Trash2, () => onDelete(full, label))}
      {canChange && onChange && !full.editable && <span className="px-3 text-sm text-muted-foreground">Can't be edited here without changing its data types</span>}
    </Row>
  );
  return (
    <li>
      <article aria-label={`Document ${label}`} className="overflow-hidden rounded-lg border bg-raised">
        <header className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 border-b px-5"><span className="caps text-muted-foreground tabular-nums">{num(n)}</span>{full.text && tools}</header>
        <div className="px-5 py-1.5">{full.text ? <div className="min-w-0 divide-y divide-border/60">{lines}</div>
          : <Note title={`This document is large (${size(full.size)})`} detail="It wasn't loaded, to keep the page quick.">{full.id && <Act size="sm" onError={showError} onAct={async () => setFull(await api('explore/one', { ...where, id: full.id }))}>Load it</Act>}</Note>}</div>
      </article>
    </li>
  );
}
const rowsOf = (docs) => docs.filter((d) => d.text).map((d) => JSON.parse(d.text));
/** Documents as a table. The columns stay where they are when the order changes, and so does the one it's sorted by.
 *  `tools` gives the buttons for a row. */
function DocTable({ rows, sort, sortable = () => true, tools }) {
  const order = useRef([]);
  const here = new Set(rows.flatMap((r) => Object.keys(r)));
  if (sort.now && sortable(sort.now.key)) here.add(sort.now.key);
  const columns = [...new Set([...order.current, ...here])].filter((c) => here.has(c)).slice(0, 40);
  useEffect(() => { order.current = columns; });
  const cell = (v) => { if (v === undefined) return ''; const one = single(v); return <span className={COLOUR[one?.[0] ?? 'mark']}>{one ? one[1].slice(0, 120) : describe(v)}</span>; };
  return <div className="px-5 py-3"><Table className="[&_td]:px-4 [&_td]:py-3.5 [&_th]:h-12 [&_th]:px-4 [&_thead]:bg-raised"><TableHeader><TableRow>{tools && <TableHead className="w-px"><span className="sr-only">Change</span></TableHead>}{columns.map((c) => (sortable(c) ? <SortHead key={c} sort={sort} by={c}>{c}</SortHead> : <TableHead key={c}>{c}</TableHead>))}</TableRow></TableHeader><TableBody>{rows.map((r, i) => <TableRow key={i} onContextMenu={offer((e) => { const key = e.target.closest('td')?.dataset.field; const v = key && r[key]; return [...(key && v !== undefined ? [copyItem('Copy value', single(v)?.[1] ?? JSON.stringify(v, null, 2), 'Value copied')] : []), copyItem('Copy document', JSON.stringify(r, null, 2), 'Document copied')]; }, true)}>{tools && <TableCell className="py-1!"><span className="flex">{tools(i)}</span></TableCell>}{columns.map((c) => <TableCell key={c} data-field={c} className="max-w-80 truncate">{cell(r[c])}</TableCell>)}</TableRow>)}</TableBody></Table></div>;
}
/** Results that are all here already, so they're sorted here too. */
export function ResultTable({ docs }) {
  const all = useMemo(() => rowsOf(docs), [docs]);
  const [rows, sort] = useSort(all, Object.fromEntries(all.flatMap(Object.keys).map((key) => [key, (r) => sortValue(r[key])])));
  return <DocTable rows={rows} sort={sort} />;
}

export function Documents({ where, type, canChange, unlocked, q, setQ, onMany }) {
  const [state, setState] = useState({ docs: null });
  const [total, setTotal] = useState(undefined);
  const { documents: view } = useSettings();
  const [plan, setPlan] = useState(null);
  const [editor, setEditor] = useState(null);
  const [bulk, setBulk] = useState(null);
  const [undoable, setUndoable] = useState({ count: 0 });
  const searches = useSearches(where, 'find');
  const used = useRef(q); // What was last searched for, and `shown` is what the documents on screen come from.
  const shown = useRef(q);
  const asking = useRef(null);
  const top = useRef(null);
  /** Shows what `next` finds. What's in the form is left alone, because it may not be searched for yet. */
  async function load(next, recount = true, asked = false) {
    asking.current?.abort();
    const { signal } = asking.current = new AbortController();
    used.current = next;
    setPlan(null); setState((s) => ({ ...s, busy: true, stopped: false, error: null }));
    const body = { ...where, type, ...toQuery(next) };
    if (recount) { setTotal(undefined); api('explore/count', body, signal).then((r) => setTotal(r.count), () => { if (!signal.aborted) setTotal(null); }); }
    try {
      const r = await api('explore/find', body, signal);
      if (!r.docs.length && next.skip) { await load({ ...next, skip: Math.max(0, next.skip - Number(next.limit)) }, recount); return; } // The last ones on this page are gone.
      shown.current = next;
      setState({ ...r, skip: next.skip });
      if (recount) say(`${plural(r.docs.length, 'document')} shown`);
      if (asked && !isEmpty('find', next)) searches.used(next);
    } catch (error) { if (!signal.aborted) setState({ docs: null, error }); }
  }
  /** Goes back to the documents that were here before the search, if there were any. */
  const stop = () => { asking.current.abort(); used.current = shown.current; setTotal(null); setState((s) => ({ ...s, busy: false, stopped: true })); say('Search stopped'); };
  const lookBack = () => api('explore/undoable', where).then(setUndoable, () => {});
  useEffect(() => { load(q); lookBack(); return () => asking.current.abort(); }, []);
  const { docs, more, ms, error, busy, stopped } = state;
  const refresh = () => load(used.current);
  const search = (next) => { setQ(next); load(next, true, true); };
  /** Another part of the same results. */
  const show = (part, recount = false) => { setQ({ ...q, ...part }); load({ ...used.current, ...part }, recount); };
  const page = (step) => { show({ skip: Math.max(0, used.current.skip + step * Number(used.current.limit)) }); top.current?.scrollIntoView({ block: 'nearest' }); };
  const parsed = useMemo(() => rowsOf(docs ?? []), [docs]);
  const written = useMemo(() => (docs ?? []).filter((d) => d.text), [docs]); // The same ones, as they came.
  // Sorts everything that matches, not only this page. What's typed but not searched for yet stays typed.
  const order = sortOf(used.current);
  const sort = { now: order, press: (key) => { const next = nextSort(order, key); load(withSort(used.current, next), false); setQ(withSort(q, next)); } };
  const change = canChange && unlocked;
  const actions = {
    onEdit: (d) => setEditor({ title: 'Edit document', about: 'Your change is saved on the server when you press Save.', action: 'Save', start: d.text, onSave: async (text) => { const saved = await api('explore/replace', { ...where, id: d.id, version: d.version, text }); setState((s) => ({ ...s, docs: s.docs.map((x) => (x.id === d.id ? saved : x)) })); setEditor(null); tell('Document saved'); lookBack(); } }),
    onCopy: (d) => add(JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(d.text)).filter(([k]) => k !== '_id')), null, 2)),
    onDelete: (d, label) => ask('Delete this document?', `${label} is removed from ${where.db}.${where.name}. You can undo this until you disconnect or quit MongoMan.`, 'Delete', async () => { await api('explore/remove', { ...where, id: d.id, version: d.version }); tell('Document deleted'); lookBack(); await refresh(); }, true),
  };
  const undo = async () => { const { was } = await api('explore/undo', where); tell(was === 'edit' ? 'The last edit is undone' : 'The deleted document is back'); lookBack(); await refresh(); };
  /** The same as in the list, but small enough for a row. */
  const tools = (i) => {
    const d = written[i];
    const label = single(parsed[i]._id)?.[1] ?? `number ${state.skip + i + 1}`;
    const tool = (name, Icon, run) => <Button size="icon" variant="ghost" title={name} aria-label={`${name} document ${label}`} onClick={run}><Icon aria-hidden="true" /></Button>;
    return <>{d.editable && tool('Edit', Pencil, () => actions.onEdit(d))}{d.editable && tool('Duplicate', CopyPlus, () => actions.onCopy(d))}{d.id && tool('Delete', Trash2, () => actions.onDelete(d, label))}</>;
  };
  const add = (start = '{\n  "name": ""\n}') => setEditor({ title: 'Add a document', about: 'An _id is made for you. To add several at once, put them in a list: [ {…}, {…} ]', action: 'Add', start, onSave: async (text) => { const r = await api('explore/insert', { ...where, text }); setEditor(null); tell(`${plural(r.added, 'document')} added`); await refresh(); } });
  return (
    <>
      <Search q={q} edit={(patch) => setQ({ ...q, ...patch })} known={names(parsed)} onSearch={(fresh) => search({ ...(fresh ?? q), skip: 0 })} menu={<SearchMenu kind="find" query={q} searches={searches} onRun={(query) => search(refill(query, q.limit))} />} />
      <BulkPanel where={where} onDone={() => { show({ skip: 0 }, true); onMany(); }} />
      <div ref={top} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-5 py-1.5">
        <Row><p role="status">{error ? 'Nothing to show' : busy ? 'Searching…' : !docs ? 'Search stopped' : !docs.length ? 'No documents found' : <>{num(state.skip + 1)} to {num(state.skip + docs.length)}{total != null && <> of {num(Math.max(total, state.skip + docs.length))}</>}<span className="text-muted-foreground">, in {num(ms)} ms</span></>}</p>{busy && <Stop onStop={stop} />}</Row>
        <Row>
          {change && undoable.count > 0 && <Act size="sm" variant="outline" busy="Undoing…" onError={showError} onAct={undo}><Undo2 aria-hidden="true" />{undoable.last === 'edit' ? 'Undo the last edit' : 'Undo the last deletion'}</Act>}
          {change && docs?.length > 0 && <><Button size="sm" variant="outline" onClick={() => setBulk('edit')}><Pencil aria-hidden="true" />Change all</Button><Button size="sm" variant="outline" onClick={() => setBulk('delete')}><Trash2 aria-hidden="true" />Delete all</Button></>}
          {change && <Button size="sm" onClick={() => add()}><Plus aria-hidden="true" />Add</Button>}
          {docs?.length > 0 && <ExportResults where={where} query={toQuery(used.current)} about={found(used.current) ? `Every document that matches this search: ${found(used.current)}.` : 'Every document in this collection.'} />}
          <Act size="sm" variant="outline" busy="Checking…" onError={showError} onAct={async () => setPlan(await api('explore/explain', { ...where, ...toQuery(used.current) }))}>How fast is this?</Act>
          <Segments label="Show as" value={view} onChange={(documents) => setSetting({ documents })} options={[['list', 'List'], ['table', 'Table']]} />
        </Row>
      </div>
      {plan && <div className="border-b px-5 py-4"><Note kind={plan.scan && plan.read > 1000 ? 'warn' : 'good'} title={plan.scan ? 'This search reads the whole collection' : `This search uses the index ${plan.indexes.join(', ')}`} detail={`MongoDB read ${plural(plan.read, 'document')} to find ${num(plan.found)}, in ${num(plan.ms)} ms.`} fix={plan.scan && plan.read > 1000 ? 'If you search like this often, add an index for these fields under Indexes.' : undefined} /></div>}
      {error && <div className="px-5 py-5"><ErrorNote error={error} /></div>}
      {!docs && !error && !stopped && <Waiting>{null}</Waiting>}
      {docs && (view === 'table' ? docs.length > 0 && <><DocTable rows={parsed} sort={sort} sortable={canSort} tools={change ? tools : undefined} />{written.length < docs.length && <p className="px-5 pb-5 text-sm text-muted-foreground">{plural(docs.length - written.length, 'document is', 'documents are')} too large for the table. Choose List to see {docs.length - written.length === 1 ? 'it' : 'them'}.</p>}</> : <ul className="grid gap-3 px-5 py-3">{docs.map((d, i) => <Doc key={d.id ?? i} n={state.skip + i + 1} doc={d} where={where} canChange={change} onChange {...actions} />)}</ul>)}
      {docs && (more || state.skip > 0) && <Row className="px-5 py-5"><Button variant="outline" disabled={!state.skip || busy} onClick={() => page(-1)}><ChevronLeft aria-hidden="true" />Previous</Button><Button variant="outline" disabled={!more || busy} onClick={() => page(1)}>Next<ChevronRight aria-hidden="true" /></Button>
        <NativeSelect aria-label="Documents per page" value={used.current.limit} onChange={(e) => show({ limit: e.target.value, skip: 0 })}>{['20', '50', '100'].map((v) => <NativeSelectOption key={v} value={v}>{v} per page</NativeSelectOption>)}</NativeSelect></Row>}
      {bulk && <BulkDialog action={bulk} where={where} search={justSearch(used.current)} words={found(used.current)} known={names(parsed)} onClose={() => setBulk(null)} />}
      {editor && <Editor {...editor} onClose={() => setEditor(null)} />}
    </>
  );
}
