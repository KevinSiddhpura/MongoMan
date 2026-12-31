import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { api, ask, say, tell } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { press } from '@/lib/keys';
import { Act, Chip, ErrorNote, Field, Note, Row, Segments, ShareBar } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Code } from './code';
import { ExportResults } from './export';
import { Stop } from './stop';
import { Doc, ResultTable } from './documents';
import { SearchMenu, useSearches } from './searches';

function useLoad(path, where) {
  const [state, setState] = useState({});
  const load = () => { let live = true; setState({}); api(path, where).then((data) => live && setState({ data }), (error) => live && setState({ error })); return () => { live = false; }; };
  useEffect(load, []);
  return [state, load];
}

// ---------- fields ----------
const percent = (n) => (n >= 0.995 ? '100%' : n < 0.01 ? 'Under 1%' : `${Math.round(n * 100)}%`);
const short = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? v.slice(0, 10) : typeof v === 'number' ? num(v) : v);
const kinds = (f) => f.kinds.map((k) => k.kind).join(', ');
export function Fields({ where }) {
  const [{ data, error }] = useLoad('explore/fields', where);
  const [fields, sort] = useSort(data?.fields ?? [], { path: (f) => f.path, share: (f) => f.share, kinds: (f) => kinds(f), values: (f) => f.low ?? f.top[0]?.value });
  return (
    <div className="grid gap-5 px-5 py-5">
      <ErrorNote error={error} />
      {!data && !error && <Waiting>Reading some documents…</Waiting>}
      {data && (data.sampled === 0 ? <p>This collection is empty.</p> : <>
        <p className="text-muted-foreground">Based on {plural(data.sampled, 'document')}, picked at random.</p>
        <Table>
          <TableHeader><TableRow><SortHead sort={sort} by="path">Field</SortHead><SortHead sort={sort} by="share">Filled in</SortHead><SortHead sort={sort} by="kinds">Holds</SortHead><SortHead sort={sort} by="values">Values</SortHead></TableRow></TableHeader>
          <TableBody>{fields.map((f) => (
            <TableRow key={f.path} className="align-top">
              <TableCell className="font-medium break-all whitespace-normal align-top">{f.path}</TableCell>
              <TableCell className="align-top"><span className="tabular-nums">{percent(f.share)}</span><ShareBar share={f.share} /></TableCell>
              <TableCell className="align-top whitespace-normal">{kinds(f)}{f.kinds.length > 1 && <span className="block text-sm text-warn">Mixed types</span>}</TableCell>
              <TableCell className="align-top whitespace-normal">{f.low != null && <span className="block">{short(f.low)} to {short(f.high)}</span>}
                {f.top.length > 0 ? <ul className="flex flex-wrap gap-x-4 gap-y-1">{f.top.map((t) => <li key={t.value} className="break-all">{t.value === '' ? 'Empty text' : short(t.value)} <span className="text-sm text-muted-foreground tabular-nums">{num(t.n)}</span></li>)}</ul> : f.unique ? <span className="text-muted-foreground">All different</span> : null}</TableCell>
            </TableRow>))}</TableBody>
        </Table></>)}
    </div>
  );
}

// ---------- indexes ----------
const KIND = { up: 'low to high', down: 'high to low' };
export function Indexes({ where, canChange, unlocked }) {
  const [{ data, error }, load] = useLoad('explore/indexes', where);
  const [rows, sort] = useSort(data ?? [], { name: (ix) => ix.name, fields: (ix) => ix.fields.map((f) => f.field).join(', '), used: (ix) => ix.used, size: (ix) => ix.size || null });
  const [adding, setAdding] = useState(false);
  const change = canChange && unlocked;
  const remove = (ix) => ask(`Remove the index ${ix.name}?`, 'Your documents stay. Searches that use this index get slower.', 'Remove', async () => { await api('explore/index/remove', { ...where, index: ix.name }); tell('Index removed'); load(); }, true);
  return (
    <div className="grid gap-5 px-5 py-5">
      <p className="max-w-[65ch] text-muted-foreground">An index is a lookup list that makes searching and sorting by its fields fast. Each one makes saving a little slower.</p>
      <ErrorNote error={error} />
      {!data && !error && <Waiting>Loading indexes…</Waiting>}
      {data && <Table>
        <TableHeader><TableRow><SortHead sort={sort} by="name">Index</SortHead><SortHead sort={sort} by="fields">Fields</SortHead><SortHead sort={sort} by="used" right>Used</SortHead><SortHead sort={sort} by="size" right>Size</SortHead>{change && <TableHead><span className="sr-only">Remove</span></TableHead>}</TableRow></TableHeader>
        <TableBody>{rows.map((ix) => (
          <TableRow key={ix.name}>
            <TableCell className="whitespace-normal"><span className="font-medium break-all">{ix.name}</span><span className="mt-1 flex flex-wrap gap-2 empty:hidden">{ix.unique && <Chip>No duplicates</Chip>}{ix.expires != null && <Chip>Expires after {ix.expires >= 86400 ? plural(Math.round(ix.expires / 86400), 'day') : plural(ix.expires, 'second')}</Chip>}{ix.sparse && <Chip>Sparse</Chip>}{ix.partial && <Chip>Partial</Chip>}{ix.hidden && <Chip>Hidden</Chip>}</span></TableCell>
            <TableCell className="whitespace-normal">{ix.fields.map((f) => <span key={f.field} className="block break-all">{f.field} <span className="text-sm text-muted-foreground">{KIND[f.kind] ?? f.kind}</span></span>)}</TableCell>
            <TableCell className="text-right tabular-nums">{ix.used == null ? '–' : plural(ix.used, 'time')}</TableCell><TableCell className="text-right tabular-nums">{size(ix.size) || '–'}</TableCell>
            {change && <TableCell className="text-right">{!ix.fixed && <Button size="sm" variant="ghost" aria-label={`Remove the index ${ix.name}`} onClick={() => remove(ix)}><Trash2 aria-hidden="true" />Remove</Button>}</TableCell>}
          </TableRow>))}</TableBody></Table>}
      {change && (adding ? <AddIndex where={where} onDone={(done) => { setAdding(false); if (done) load(); }} /> : <div><Button onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add an index</Button></div>)}
      {canChange && !unlocked && <p className="text-sm text-muted-foreground">To add or remove indexes, turn on "Allow changes" at the top.</p>}
    </div>
  );
}
function AddIndex({ where, onDone }) {
  const [keys, setKeys] = useState([{ field: '', kind: 'up' }]);
  const [unique, setUnique] = useState(false);
  const [days, setDays] = useState('');
  const [error, setError] = useState(null);
  const edit = (i, patch) => setKeys(keys.map((k, n) => (n === i ? { ...k, ...patch } : k)));
  return (
    <section aria-label="Add an index" className="grid max-w-2xl gap-5 rounded-lg border border-input p-5">
      <h3 className="display text-xl">Add an index</h3>
      {keys.map((k, i) => <div key={i} className="flex flex-wrap items-end gap-2"><Field className="flex-1" label={i ? 'Then by' : 'Field'} value={k.field} onChange={(e) => edit(i, { field: e.target.value })} />
        <NativeSelect aria-label={`Order for field ${i + 1}`} value={k.kind} onChange={(e) => edit(i, { kind: e.target.value })}><NativeSelectOption value="up">Low to high</NativeSelectOption><NativeSelectOption value="down">High to low</NativeSelectOption><NativeSelectOption value="text">Words in text</NativeSelectOption></NativeSelect>
        {i > 0 && <Button variant="ghost" size="icon" aria-label={`Remove field ${i + 1}`} onClick={() => setKeys(keys.filter((_, n) => n !== i))}><X aria-hidden="true" /></Button>}</div>)}
      <div><Button variant="link" onClick={() => setKeys([...keys, { field: '', kind: 'up' }])}><Plus aria-hidden="true" />Add another field</Button></div>
      <label className="flex items-center gap-3"><Checkbox checked={unique} onCheckedChange={(v) => setUnique(v === true)} />Don't allow two documents with the same value</label>
      {keys.length === 1 && <Field className="max-w-sm" label="Delete documents after this many days" inputMode="numeric" placeholder="Never" hint="Only for a date field. MongoDB then deletes old documents by itself, starting right away." value={days} onChange={(e) => setDays(e.target.value.replace(/[^\d.]/g, ''))} />}
      <ErrorNote error={error} />
      <Row><Act busy="Building…" disabled={!keys.some((k) => k.field.trim())} onError={setError} onAct={async () => {
        const run = async () => { await api('explore/index/add', { ...where, keys, unique, days: keys.length === 1 ? days : '' }); tell('Index added'); onDone(true); };
        if (keys.length === 1 && days !== '') ask('Let MongoDB delete old documents?', `Documents whose "${keys[0].field}" is more than ${days} days ago are deleted, including ones that are already there. This can't be undone.`, 'Add the index', run, true); else await run();
      }}>Add the index</Act><Button variant="outline" onClick={() => onDone(false)}>Go back</Button></Row>
    </section>
  );
}

// ---------- aggregation ----------
const STEPS = [
  ['$match', 'Keep only some documents', '{ status: "open" }'], ['$group', 'Group and add up', '{ _id: "$city", total: { $sum: 1 } }'], ['$sort', 'Sort', '{ total: -1 }'], ['$project', 'Choose fields', '{ name: 1, city: 1 }'],
  ['$addFields', 'Add a field', '{ full: { $concat: ["$first", " ", "$last"] } }'], ['$unwind', 'Split a list into documents', '"$items"'], ['$lookup', 'Join another collection', '{ from: "customers", localField: "customer", foreignField: "_id", as: "customer" }'],
  ['$limit', 'Keep the first few', '10'], ['$skip', 'Leave out the first few', '10'], ['$count', 'Count', '"total"'], ['$sample', 'Pick at random', '{ size: 10 }'], ['$unset', 'Remove fields', '["note"]'], ['$bucketAuto', 'Sort into ranges', '{ groupBy: "$total", buckets: 5 }'], ['$facet', 'Several at once', '{ cities: [{ $sortByCount: "$city" }] }'],
];
const step = (op) => ({ key: Math.random(), op, body: STEPS.find((s) => s[0] === op)[2] });
export const freshSteps = () => [step('$group'), step('$sort')];
export function Aggregation({ where, steps, setSteps }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [view, setView] = useState('table');
  const [ran, setRan] = useState(null); // The steps behind the result, which may have been changed since.
  const searches = useSearches(where, 'steps');
  const [busy, setBusy] = useState(false);
  const asking = useRef(null);
  const go = useRef(null);
  useEffect(() => () => asking.current?.abort(), []);
  const run = async (stages = steps) => {
    asking.current?.abort();
    const { signal } = asking.current = new AbortController();
    setError(null); setBusy(true);
    try {
      const r = await api('explore/aggregate', { ...where, stages, limit: 50 }, signal);
      setResult(r); setRan(stages); say(plural(r.docs.length, 'result'));
      if (stages.length) searches.used({ steps: stages });
    } catch (e) { if (!signal.aborted) { setError(e); setResult(null); } } finally { if (asking.current.signal === signal) setBusy(false); }
  };
  const again = ({ steps: old }) => { const next = old.map((s) => ({ ...s, key: Math.random() })); setSteps(next); run(next); };
  const edit = (i, patch) => setSteps(steps.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  const swap = (i, j) => { const next = [...steps]; [next[i], next[j]] = [next[j], next[i]]; setSteps(next); };
  return (
    <div className="grid gap-4 py-3" onKeyDown={(e) => press(go, e, 'enter')}>
      <Row className="justify-between px-5"><p className="text-muted-foreground">Documents go through these steps from top to bottom. Nothing on the server is changed.</p><SearchMenu kind="steps" query={{ steps }} searches={searches} onRun={again} /></Row>
      <ol className="grid gap-4 px-5">{steps.map((s, i) => {
        const known = STEPS.find((x) => x[0] === s.op);
        return (
          <li key={s.key} aria-label={`Step ${i + 1}`} className="grid gap-3 rounded-lg border border-input p-4">
            <Row className="justify-between"><Row><span aria-hidden="true" className="caps text-muted-foreground">{i + 1}</span>
              <NativeSelect aria-label={`What step ${i + 1} does`} value={s.op} onChange={(e) => edit(i, { op: e.target.value, ...(s.body.trim() === known[2] || !s.body.trim() ? { body: step(e.target.value).body } : {}) })}>{STEPS.map(([op, text]) => <NativeSelectOption key={op} value={op}>{text} ({op})</NativeSelectOption>)}</NativeSelect></Row>
              <Row className="gap-0"><Button variant="ghost" size="icon" disabled={!i} aria-label={`Move step ${i + 1} up`} onClick={() => swap(i, i - 1)}><ArrowUp aria-hidden="true" /></Button><Button variant="ghost" size="icon" disabled={i === steps.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => swap(i, i + 1)}><ArrowDown aria-hidden="true" /></Button><Button variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps(steps.filter((_, n) => n !== i))}><X aria-hidden="true" /></Button></Row></Row>
            <Code label={<span className="sr-only">Settings for step {i + 1}</span>} value={s.body} onChange={(e) => edit(i, { body: e.target.value })} hint={`For example: ${known[2]}`} />
          </li>);
      })}</ol>
      <Row className="px-5"><Act ref={go} title="Ctrl+Enter" aria-keyshortcuts="Control+Enter" busy="Running…" onAct={() => run()}>Run</Act>{busy && <Stop onStop={() => { asking.current.abort(); say('Stopped'); }} />}<Button variant="outline" onClick={() => setSteps([...steps, step('$match')])}><Plus aria-hidden="true" />Add a step</Button></Row>
      {error && <div className="px-5"><ErrorNote error={error} /></div>}
      {result && <div className="border-t"><div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4"><p role="status">{result.more ? 'The first 50 results' : plural(result.docs.length, 'result')}<span className="text-muted-foreground">, in {num(result.ms)} ms</span></p><Row>{result.docs.length > 0 && <ExportResults where={where} query={{ kind: 'steps', stages: ran }} about="Everything that comes out of the last step." />}<Segments label="Show results as" value={view} onChange={setView} options={[['table', 'Table'], ['list', 'List']]} /></Row></div>
        {!result.docs.length ? <div className="p-5"><Note title="No documents came out of the last step" /></div> : view === 'table' ? <ResultTable docs={result.docs} /> : <ul className="grid gap-4 p-5">{result.docs.map((d, i) => <Doc key={i} n={i + 1} doc={d} where={where} />)}</ul>}</div>}
    </div>
  );
}
