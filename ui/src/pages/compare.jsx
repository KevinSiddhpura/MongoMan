import { useEffect, useId, useState } from 'react';
import { api, go, poll, set, showError, useApp } from '@/lib/store';
import { num, plural, sum } from '@/lib/format';
import { Act, Back, Bar, Choices, ErrorNote, Intro, Note, Panes, Screen, Section } from '@/components/common/bits';
import { Comparing, Waiting } from '@/components/common/pixels';
import { ServerPicker } from '@/components/connections/picker';
import { Differences } from '@/components/tasks/differences';
import { Meter, Now, ProgressTree, verifyPercent, verifyRows } from '@/components/tasks/progress-tree';
import { Busy } from '@/components/tasks/task';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useInventory } from '@/lib/inventory';

/** One of the two: a server, and a database on it. `like` is chosen by itself when there's one with that name. */
function Pick({ title, prefer, value, onChange, like = null }) {
  const id = useId();
  const { items, error } = useInventory(value.side);
  const connected = Boolean(useApp()[value.side]);
  const dbs = items && [...new Set(items.map((i) => i.db))];
  useEffect(() => { if (dbs && !dbs.includes(value.db)) onChange({ ...value, db: dbs.includes(like) ? like : '' }); }, [items, like]);
  return (
    <div className="grid min-w-0 content-start gap-5">
      <ServerPicker side={value.side} prefer={prefer} onSide={(side) => onChange({ side, db: '' })} label={title} />
      <ErrorNote error={error} />
      {connected && !items && !error && <Waiting>Looking at the databases…</Waiting>}
      {dbs?.length === 0 && <p>This server has no databases you can see.</p>}
      {dbs?.length > 0 && <div className="grid gap-2 [&_[data-slot=native-select-wrapper]]:w-full"><Label htmlFor={id} className="text-base">Database</Label><NativeSelect id={id} className="w-full" value={value.db} onChange={(e) => onChange({ ...value, db: e.target.value })}><NativeSelectOption value="">Choose one</NativeSelectOption>{dbs.map((db) => <NativeSelectOption key={db} value={db}>{db}</NativeSelectOption>)}</NativeSelect></div>}
    </div>
  );
}

const WORDS = { failed: 'The comparison didn\'t finish', cancelled: 'Comparison cancelled' };
function Result({ task }) {
  const running = task.status === 'running';
  const rows = running ? verifyRows({ items: task.rows, mode: task.mode }) : [];
  const percent = running ? verifyPercent({ items: task.rows, mode: task.mode }) : 100;
  const r = task.report;
  const bad = r?.results.filter((x) => x.problems.length) ?? [];
  const apart = task.onlyFirst.length + task.onlySecond.length;
  const names = task.sides.map((s) => `${s.db} on ${s.label}`);
  const seen = Math.floor(sum(rows, (x) => x.done));
  const again = async () => { await api('task/clear', {}); set({ task: null }); };
  return (
    <Screen>
      <Intro back={running ? undefined : <Back onBack={again}>Back to choosing databases</Back>} title={running ? 'Comparing' : !r ? WORDS[task.status] : r.ok ? 'They\'re the same' : 'They\'re different'} art={<Comparing running={running} percent={r || running ? percent : 0} wrong={r && !r.ok ? Math.max(0.1, (bad.length + apart) / (r.results.length + apart)) : 0} />}>
        {names[0]}, and {names[1]}.{running && ` ${num(seen)} of ${plural(Math.max(seen, sum(rows, (x) => x.total)), 'document')} compared.`}
      </Intro>
      <Panes><Section title="Result" meta={running ? `${percent}%` : r && plural(r.results.length, 'collection')}>
        {running && <><Meter value={percent} label="Comparing" className="h-8" /><Now rows={rows} />{rows.length > 0 && <ProgressTree rows={rows} label="What is being compared" />}</>}
        <ErrorNote error={task.error} />
        {r && <>
          {r.ok ? <Note kind="good" title={r.mode === 'full' ? 'Every document, index and setting is the same' : 'Counts, indexes, settings and sampled documents are the same'} />
            : <Note kind="warn" title={[bad.length && `${plural(bad.length, 'collection')} with differences`, apart && `${plural(apart, 'collection')} on one side only`].filter(Boolean).join(', and ')} detail="If something is being saved while they're compared, small differences are normal." />}
          {task.onlyFirst.length > 0 && <Note title={`Only in the first, ${names[0]}`} detail={task.onlyFirst.join(', ')} />}
          {task.onlySecond.length > 0 && <Note title={`Only in the second, ${names[1]}`} detail={task.onlySecond.join(', ')} />}
          {r.results.length > 0 && <Differences results={r.results} heads={['First', 'Second']} name={(x) => x.to.slice(task.sides[1].db.length + 1)} />}
        </>}
      </Section></Panes>
      <Bar>{running ? <Act variant="outline" onError={showError} onAct={async () => { await api('task/cancel', {}); await poll(); }}>Cancel</Act>
        : <Act variant="outline" onError={showError} onAct={again}>Compare something else</Act>}</Bar>
    </Screen>
  );
}

export function Compare() {
  const { task, source, target, job } = useApp();
  const [left, setLeft] = useState({ side: source ? 'source' : 'target', db: '' });
  const [right, setRight] = useState({ side: target ? 'target' : 'source', db: '' });
  const [mode, setMode] = useState('full');
  if (task?.kind === 'compare') return <Result task={task} />;
  const connected = source || target;
  const same = left.side === right.side && left.db && left.db === right.db;
  const ready = left.db && right.db && !same && task?.status !== 'running';
  return (
    <Screen>
      <Intro title={<>Compare <span className="text-to">two databases</span></>} art="compare">See what's different between two databases, on one server or on two. Both are only read.</Intro>
      <Panes cols={connected ? '1fr 1fr 1fr' : '1fr'}><Section n="01" title="First"><Busy /><Pick title="Which database?" prefer="source" value={left} onChange={setLeft} /></Section>
      {connected && <Section n="02" title="Second"><Pick title="Compared with which one?" prefer="target" value={right} onChange={setRight} like={left.side === right.side ? null : left.db} />
        {same && <Note kind="warn" title="That's the same database twice" detail="Choose another one on either side." />}</Section>}
      {connected && <Section n="03" title="How closely"><Choices label="What should be compared?" value={mode} onChange={setMode} options={[{ value: 'full', title: 'Every document', text: 'The only way to be certain. Large databases take a while.' }, { value: 'quick', title: 'A quick look', text: 'Counts, indexes, settings and up to 1,000 documents of each collection.' }]} /></Section>}</Panes>
      {connected && <Bar><Act disabled={!ready} busy="Starting…" onError={showError} onAct={async () => { set({ task: await api('compare', { left, right, mode }) }); await poll(); }}>Compare them</Act>{!ready && !same && <span className="text-sm text-muted-foreground">{task?.status === 'running' ? 'Something else is running' : 'Choose a database on both sides first'}</span>}
        {job && <button type="button" className="text-sm underline underline-offset-4" onClick={() => go('move')}>Verify your last move instead</button>}</Bar>}
    </Screen>
  );
}
