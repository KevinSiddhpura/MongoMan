import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, CopyPlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, ask, say, tell, showError } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { Act, ErrorNote, Note, Row } from '@/components/common/bits';
import { SortHead } from '@/components/common/sort';
import { nextSort, sorted } from '@/lib/sort';
import { Segments } from '@/components/connections/server';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { BulkDialog, BulkPanel } from './bulk';
import { inWords, isEmpty, NO_VALUE, OPS, SearchBar, useSearches } from './searches';
import { describe, Lines, names, single, sortValue } from './value';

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
export const Code = ({ label, hint, ...props }) => { const id = useId(); return <div className="grid content-start gap-2"><Label htmlFor={id} className="text-base">{label}</Label><Textarea id={id} spellCheck={false} autoComplete="off" className="font-mono text-sm" aria-describedby={hint ? `${id}-hint` : undefined} {...props} />{hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}</div>; };

function Search({ q, edit, known, onSearch }) {
  const list = useId();
  const rule = (i, patch) => edit({ rules: q.rules.map((r, n) => (n === i ? { ...r, ...patch } : r)) });
  return (
    <form className="grid gap-4 border-b px-5 py-5" onSubmit={(e) => { e.preventDefault(); onSearch(); }} aria-label="Search">
      <datalist id={list}>{known.map((k) => <option key={k} value={k} />)}</datalist>
      {q.mode === 'form' ? <>
        <ul className="grid gap-3">{q.rules.map((r, i) => (
          <li key={r.key} role="group" aria-label={`Condition ${i + 1}`} className="flex flex-wrap items-center gap-2">
            <Input list={list} className="w-52 flex-none" aria-label="Field" placeholder="Field, such as city" autoComplete="off" spellCheck={false} value={r.field} onChange={(e) => rule(i, { field: e.target.value })} />
            <NativeSelect aria-label="How to compare" value={r.op} onChange={(e) => rule(i, { op: e.target.value })}>{OPS.map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}</NativeSelect>
            {!NO_VALUE.includes(r.op) && <Input className="w-52 flex-1" aria-label="Value" placeholder="Value" autoComplete="off" spellCheck={false} value={r.value} onChange={(e) => rule(i, { value: e.target.value })} />}
            {q.rules.length > 1 && <Button type="button" variant="ghost" size="icon" aria-label={`Remove condition ${i + 1}`} onClick={() => edit({ rules: q.rules.filter((_, n) => n !== i) })}><X aria-hidden="true" /></Button>}
          </li>))}</ul>
        <Row className="gap-x-6">
          <Button type="button" variant="link" onClick={() => edit({ rules: [...q.rules, line()] })}><Plus aria-hidden="true" />Add a condition</Button>
          {q.rules.length > 1 && <Segments label="Which conditions must match" value={q.any} onChange={(any) => edit({ any })} options={[['all', 'Match all'], ['any', 'Match any']]} />}
          <div className="flex flex-wrap items-center gap-2"><Label htmlFor={`${list}-sort`}>Sort by</Label><Input id={`${list}-sort`} list={list} className="w-40" placeholder="Any order" autoComplete="off" value={q.sort} onChange={(e) => edit({ sort: e.target.value })} />
            <NativeSelect aria-label="Sort direction" value={q.down} onChange={(e) => edit({ down: e.target.value })}><NativeSelectOption value="up">Low to high</NativeSelectOption><NativeSelectOption value="down">High to low</NativeSelectOption></NativeSelect></div>
        </Row>
      </> : <div className="grid gap-4 grid-cols-3"><Code label="Filter" placeholder={'{ total: { $gt: 100 } }'} value={q.filter} onChange={(e) => edit({ filter: e.target.value })} /><Code label="Sort" placeholder="{ total: -1 }" value={q.sortText} onChange={(e) => edit({ sortText: e.target.value })} /><Code label="Only these fields" placeholder="{ name: 1 }" value={q.fields} onChange={(e) => edit({ fields: e.target.value })} /></div>}
      <Row><Button type="submit">Search</Button><Button type="button" variant="outline" onClick={() => onSearch({ ...blank(), mode: q.mode, limit: q.limit })}>Clear</Button>
        <Button type="button" variant="link" className="ml-auto" onClick={() => edit({ mode: q.mode === 'form' ? 'code' : 'form' })}>{q.mode === 'form' ? 'Write a MongoDB filter instead' : 'Use the simple search'}</Button></Row>
    </form>
  );
}

/** Edits or adds a document as text. */
function Editor({ start, title, about, action, onSave, onClose }) {
  const [text, setText] = useState(start);
  const [error, setError] = useState(null);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) { if (text === start) onClose(); else ask('Throw away your changes?', 'What you typed isn\'t saved yet.', 'Throw away', onClose, true); } }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{about}</DialogDescription></DialogHeader>
        <Code label="Document" className="max-h-[52vh] min-h-60 font-mono text-sm" value={text} onChange={(e) => setText(e.target.value)} hint={'Put text in quotes. Dates look like { "$date": "2026-01-31T00:00:00Z" }.'} />
        <ErrorNote error={error} />
        <Row className="justify-end"><Button variant="outline" onClick={() => (text === start ? onClose() : ask('Throw away your changes?', 'What you typed isn\'t saved yet.', 'Throw away', onClose, true))}>Go back</Button><Act busy="Saving…" onError={setError} onAct={async () => { setError(null); await onSave(text); }}>{action}</Act></Row>
      </DialogContent>
    </Dialog>
  );
}

export function Doc({ doc, where, onChange, onEdit, onCopy, onDelete, canChange, n }) {
  const [full, setFull] = useState(doc);
  useEffect(() => setFull(doc), [doc]);
  const value = full.text && JSON.parse(full.text);
  const id = value && '_id' in value ? single(value._id)?.[1] : null;
  const label = id ?? `number ${n}`;
  const tool = (name, Icon, run) => <Button size="sm" variant="ghost" aria-label={`${name} document ${label}`} onClick={run}><Icon aria-hidden="true" />{name}</Button>;
  return (
    <li className="border-b">
      <article aria-label={`Document ${label}`} className="grid gap-3 px-5 py-4">
        {full.text ? <div className="min-w-0"><Lines value={value} /></div>
          : <Note title={`This document is large (${size(full.size)})`} detail="It wasn't loaded, to keep the page quick.">{full.id && <Act size="sm" onError={showError} onAct={async () => setFull(await api('explore/one', { ...where, id: full.id }))}>Load it</Act>}</Note>}
        {full.text && <Row className="-ml-3.5 gap-1">
          {tool('Copy', Copy, () => navigator.clipboard.writeText(full.text).then(() => tell('Document copied'), () => showError({ title: 'The browser didn\'t allow copying' })))}
          {canChange && full.editable && tool('Edit', Pencil, () => onEdit(full))}
          {canChange && full.editable && tool('Duplicate', CopyPlus, () => onCopy(full))}
          {canChange && full.id && tool('Delete', Trash2, () => onDelete(full, label))}
          {canChange && onChange && !full.editable && <span className="px-3 text-sm text-muted-foreground">Can't be edited here without changing its data types</span>}
        </Row>}
      </article>
    </li>
  );
}
const rowsOf = (docs) => docs.filter((d) => d.text).map((d) => JSON.parse(d.text));
/** Documents as a table. The columns stay where they are when the order changes, and so does the one it's sorted by. */
function DocTable({ rows, sort, sortable = () => true }) {
  const order = useRef([]);
  const here = new Set(rows.flatMap((r) => Object.keys(r)));
  if (sort.now && sortable(sort.now.key)) here.add(sort.now.key);
  const columns = [...new Set([...order.current, ...here])].filter((c) => here.has(c)).slice(0, 40);
  useEffect(() => { order.current = columns; });
  const cell = (v) => { if (v === undefined) return ''; const one = single(v); return one ? one[1].slice(0, 120) : describe(v); };
  return <div className="px-5 py-4"><Table><TableHeader><TableRow>{columns.map((c) => (sortable(c) ? <SortHead key={c} sort={sort} by={c}>{c}</SortHead> : <TableHead key={c}>{c}</TableHead>))}</TableRow></TableHeader><TableBody>{rows.map((r, i) => <TableRow key={i}>{columns.map((c) => <TableCell key={c} className={`max-w-80 truncate ${single(r[c] ?? null)?.[0] === 'number' ? 'tabular-nums' : ''}`}>{cell(r[c])}</TableCell>)}</TableRow>)}</TableBody></Table></div>;
}
/** Results that are all here already, so they're sorted here too. */
export function ResultTable({ docs }) {
  const all = useMemo(() => rowsOf(docs), [docs]);
  const [now, setNow] = useState(null);
  return <DocTable rows={now ? sorted(all, (r) => sortValue(r[now.key]), now.down) : all} sort={{ now, press: (key) => setNow(nextSort(now, key)) }} />;
}

export function Documents({ where, type, canChange, unlocked, q, setQ, onMany }) {
  const [state, setState] = useState({ docs: null });
  const [total, setTotal] = useState(undefined);
  const [view, setView] = useState('list');
  const [plan, setPlan] = useState(null);
  const [editor, setEditor] = useState(null);
  const [bulk, setBulk] = useState(null);
  const searches = useSearches(where, 'find');
  const used = useRef(q);
  const turn = useRef(0);
  const top = useRef(null);
  async function load(next = q, recount = true, asked = false) {
    const mine = ++turn.current;
    used.current = next;
    setQ(next); setPlan(null); setState((s) => ({ ...s, busy: true, error: null }));
    const body = { ...where, type, ...toQuery(next) };
    if (recount) { setTotal(undefined); api('explore/count', body).then((r) => mine === turn.current && setTotal(r.count), () => mine === turn.current && setTotal(null)); }
    try {
      const r = await api('explore/find', body);
      if (mine === turn.current) { setState({ ...r, skip: next.skip }); if (recount) say(`${plural(r.docs.length, 'document')} shown`); if (asked && !isEmpty('find', next)) searches.used(next); }
    } catch (error) { if (mine === turn.current) setState({ docs: null, error }); }
  }
  useEffect(() => { load(); return () => { turn.current++; }; }, []);
  const { docs, more, ms, error, busy } = state;
  const refresh = () => load(used.current);
  const page = (step) => { load({ ...used.current, skip: Math.max(0, used.current.skip + step * Number(used.current.limit)) }, false); top.current?.scrollIntoView({ block: 'nearest' }); };
  const parsed = useMemo(() => rowsOf(docs ?? []), [docs]);
  // Sorts everything that matches, not only this page. What's typed but not searched for yet stays typed.
  const order = sortOf(used.current);
  const sort = { now: order, press: (key) => { const next = nextSort(order, key); load(withSort(used.current, next), false); setQ(withSort(q, next)); } };
  const change = canChange && unlocked;
  const actions = {
    onEdit: (d) => setEditor({ title: 'Edit document', about: 'Your change is saved on the server when you press Save.', action: 'Save', start: d.text, onSave: async (text) => { const saved = await api('explore/replace', { ...where, id: d.id, version: d.version, text }); setState((s) => ({ ...s, docs: s.docs.map((x) => (x.id === d.id ? saved : x)) })); setEditor(null); tell('Document saved'); } }),
    onCopy: (d) => add(JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(d.text)).filter(([k]) => k !== '_id')), null, 2)),
    onDelete: (d, label) => ask('Delete this document?', `${label} is removed from ${where.db}.${where.name}. This can't be undone.`, 'Delete', async () => { await api('explore/remove', { ...where, id: d.id, version: d.version }); tell('Document deleted'); await refresh(); }, true),
  };
  const add = (start = '{\n  "name": ""\n}') => setEditor({ title: 'Add a document', about: 'An _id is made for you. To add several at once, put them in a list: [ {…}, {…} ]', action: 'Add', start, onSave: async (text) => { const r = await api('explore/insert', { ...where, text }); setEditor(null); tell(`${plural(r.added, 'document')} added`); await refresh(); } });
  return (
    <>
      <Search q={q} edit={(patch) => setQ({ ...q, ...patch })} known={names(parsed)} onSearch={(fresh) => load({ ...(fresh ?? q), skip: 0 }, true, true)} />
      <SearchBar kind="find" query={q} searches={searches} onRun={(query) => load(refill(query, q.limit), true, true)} />
      <BulkPanel where={where} onDone={() => { load({ ...used.current, skip: 0 }); onMany(); }} />
      <div ref={top} className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <p role="status">{error ? 'Nothing to show' : !docs || busy ? 'Searching…' : !docs.length ? 'No documents found' : <>{num(state.skip + 1)} to {num(state.skip + docs.length)}{total != null && <> of {num(Math.max(total, state.skip + docs.length))}</>}<span className="text-muted-foreground">, in {num(ms)} ms</span></>}</p>
        <Row>
          {change && docs?.length > 0 && <><Button size="sm" variant="outline" onClick={() => setBulk('edit')}><Pencil aria-hidden="true" />Change all</Button><Button size="sm" variant="outline" onClick={() => setBulk('delete')}><Trash2 aria-hidden="true" />Delete all</Button></>}
          {change && <Button size="sm" onClick={() => add()}><Plus aria-hidden="true" />Add</Button>}
          <Act size="sm" variant="outline" busy="Checking…" onError={showError} onAct={async () => setPlan(await api('explore/explain', { ...where, ...toQuery(used.current) }))}>How fast is this?</Act>
          <Segments label="Show as" value={view} onChange={setView} options={[['list', 'List'], ['table', 'Table']]} />
        </Row>
      </div>
      {plan && <div className="border-b px-5 py-4"><Note kind={plan.scan && plan.read > 1000 ? 'warn' : 'good'} title={plan.scan ? 'This search reads the whole collection' : `This search uses the index ${plan.indexes.join(', ')}`} detail={`MongoDB read ${plural(plan.read, 'document')} to find ${num(plan.found)}, in ${num(plan.ms)} ms.`} fix={plan.scan && plan.read > 1000 ? 'If you search like this often, add an index for these fields under Indexes.' : undefined} /></div>}
      {error && <div className="px-5 py-5"><ErrorNote error={error} /></div>}
      {!docs && !error && <Waiting>{null}</Waiting>}
      {docs && (view === 'table' ? docs.length > 0 && <DocTable rows={parsed} sort={sort} sortable={canSort} /> : <ul>{docs.map((d, i) => <Doc key={d.id ?? i} n={state.skip + i + 1} doc={d} where={where} canChange={change} onChange {...actions} />)}</ul>)}
      {docs && (more || state.skip > 0) && <Row className="px-5 py-5"><Button variant="outline" disabled={!state.skip || busy} onClick={() => page(-1)}><ChevronLeft aria-hidden="true" />Previous</Button><Button variant="outline" disabled={!more || busy} onClick={() => page(1)}>Next<ChevronRight aria-hidden="true" /></Button>
        <NativeSelect aria-label="Documents per page" value={used.current.limit} onChange={(e) => load({ ...used.current, limit: e.target.value, skip: 0 }, false)}>{['20', '50', '100'].map((v) => <NativeSelectOption key={v} value={v}>{v} per page</NativeSelectOption>)}</NativeSelect></Row>}
      {bulk && <BulkDialog action={bulk} where={where} search={justSearch(used.current)} words={found(used.current)} known={names(parsed)} onClose={() => setBulk(null)} />}
      {editor && <Editor {...editor} onClose={() => setEditor(null)} />}
    </>
  );
}
