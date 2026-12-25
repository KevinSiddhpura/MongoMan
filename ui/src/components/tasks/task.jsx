import { api, explore, poll, set, showError, TASK, taskProgress, useApp } from '@/lib/store';
import { num, plural, size } from '@/lib/format';
import { Act, Back, Bar, ErrorNote, Figures, Intro, Note, Panes, Screen, Section } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { ShowFolder } from '@/components/common/folder';
import { Working } from '@/components/common/pixels';
import { openAt } from '@/lib/places';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/tasks/progress-tree';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

const PHASE = { waiting: 'Waiting', reading: 'Reading fields', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped' };

function Imported({ task }) {
  const { report, items: [i], name, db } = task;
  const running = task.status === 'running';
  const left = report.same + report.refused;
  return <>
    {running && <p className="text-lg">{i.phase === 'reading' ? <>Checking the file first. {i.checked > 0 && `${num(i.checked)} documents are fine so far. `}Nothing is saved until all of it has been read.</> : <>Adding documents to {i.ns}.</>}</p>}
    {task.status === 'done' && left > 0 && <Note kind="warn" title={`${plural(left, 'document')} left out`} detail={[report.same && `${plural(report.same, 'document')} had an _id, or another value that must be unique, that's already used.`, report.refused && `MongoDB refused ${num(report.refused)}. ${report.reason}`].filter(Boolean).join(' ')} />}
    {!running && task.status !== 'done' && (i.done > 0 ? <Note kind="warn" title={`${plural(i.done, 'document')} had already been added`} detail={`They're still in ${name}, in the database ${db}.`} fix="If you import the file again, documents without an _id of their own would be there twice." /> : <Note title="Nothing was added" detail="Your database is as it was before." />)}
    <Figures items={[['Added', num(i.done)], i.total != null && ['In the file', num(i.total)], left > 0 && ['Left out', num(left)]]} />
  </>;
}

/** What's said under the title once the work has stopped. */
function outcome(task, saved) {
  if (task.kind === 'import') return `${task.items[0].file}, into ${task.items[0].ns}`;
  if (task.kind === 'restore') return null;
  if (task.kind === 'check') return { done: 'All of it was read, and every checksum matches.', failed: 'Make a new backup while your data is still there.', cancelled: 'It wasn\'t read to the end, so this says nothing about the rest.' }[task.status];
  if (task.status === 'cancelled') return 'Nothing unfinished was left behind.';
  return saved ? `Saved to ${task.file ?? task.folder}` : 'Nothing was saved.';
}
const AGAIN = { backup: 'Make another backup', check: 'Back to your backups', unlock: 'Back to your backups', restore: 'Restore another backup', export: 'Export something else', import: 'Import another file' };

/** Progress and result of a backup, restore, import or export. */
export function TaskPanel() {
  const app = useApp();
  const { task, desktop } = app;
  const p = taskProgress(task);
  const words = TASK[task.kind];
  const [rows, sort] = useSort(task.items, { ns: (i) => i.ns, done: (i) => (i.type === 'view' && !i.done ? null : i.done), phase: (i) => PHASE[i.phase] });
  const running = task.status === 'running';
  // A backup is one file, so it's there or it isn't. An export can have worked for some collections.
  const saved = ['backup', 'unlock'].includes(task.kind) ? task.status === 'done' : task.kind === 'export' && task.items.some((i) => i.phase === 'done');
  const act = (name) => async () => { await api(`task/${name}`, {}); await poll(); };
  const again = async () => { await api('task/clear', {}); set({ task: null }); };
  const plain = ['import', 'unlock'].includes(task.kind);
  return (
    <Screen>
      <Intro back={running || app.from ? undefined : <Back onBack={again}>Back</Back>} title={words[task.status]} art={<Working kind={task.kind} percent={p.percent} running={running} />}>{running ? `You can use the rest of the app${!desktop ? ', or close this browser tab. Keep the MongoMan window open.' : desktop.tray ? ', or close this window. The icon next to the clock brings it back.' : '. If you close the window, MongoMan asks first.'}` : outcome(task, saved)}</Intro>
      <Panes cols={plain ? '1fr' : '1fr 1.4fr'}><Section title="Progress" meta={p.percent == null ? `${num(p.done)} documents` : `${p.percent}%`}>
        {p.percent != null && <Meter value={p.percent} label={words.running} className="h-8" />}
        {task.kind === 'check' && <p className="break-all text-muted-foreground">{task.file}</p>}
        {task.locked && task.status === 'done' && <Note title="This backup is locked" detail="It only opens with the password you chose. Write that password down if you haven't yet." />}
        <ErrorNote error={task.error} />
        {task.left?.length > 0 && <Note kind="warn" title="Time-series collections aren't in this backup" detail={task.left.join(', ')} fix="Export them as JSON instead." />}
        {task.kind === 'import' ? <Imported task={task} /> : task.kind === 'unlock' ? <Figures items={[['File size', size(task.bytes)]]} /> : <Figures items={[task.kind === 'backup' && p.known && ['Found', num(p.total)], [task.kind === 'backup' ? 'Backed up' : 'Documents', num(p.done)], ['Collections', num(task.items.length)], !['restore', 'check'].includes(task.kind) && ['File size', size(task.bytes ?? task.items.reduce((n, i) => n + i.bytes, 0))]]} />}
      </Section>
      {!plain && <Section title="Collections" className="py-2">
        <Table>
          <TableHeader><TableRow><SortHead sort={sort} by="ns">Collection</SortHead><SortHead sort={sort} by="done" right>Documents</SortHead><SortHead sort={sort} by="phase">Status</SortHead></TableRow></TableHeader>
          <TableBody>{rows.map((i) => (
            <TableRow key={i.ns}><TableCell className="break-all whitespace-normal">{i.ns}{i.file && <span className="block text-sm text-muted-foreground">{i.file}</span>}</TableCell><TableCell className="text-right tabular-nums">{i.type === 'view' && !i.done ? 'View' : num(i.done)}</TableCell>
              <TableCell className="whitespace-normal">{PHASE[i.phase]}{(i.error || i.note) && <span className={`block text-sm ${i.error ? 'text-destructive' : 'text-muted-foreground'}`}>{i.error ?? i.note}</span>}</TableCell></TableRow>
          ))}</TableBody>
        </Table>
      </Section>}</Panes>
      <Bar>
        {running ? <Act variant="outline" onAct={act('cancel')} onError={showError}>Cancel</Act> : <>
          {task.kind === 'import' && task.status === 'done' && app[task.side] && <Button onClick={() => { openAt(app[task.side], task); explore(task.side); }}>See them in Explore</Button>}
          {saved && task.status !== 'cancelled' && <ShowFolder variant="default" />}
          <Act variant="outline" onAct={again} onError={showError}>{AGAIN[task.kind]}</Act>
        </>}
      </Bar>
    </Screen>
  );
}
/** Shown on a page when one of the other kinds of work is running. */
export const Busy = () => { const { task } = useApp(); return task?.status === 'running' ? <Note kind="info" title={`${TASK[task.kind].running} right now`} detail="Only one job like this runs at a time. Wait for it, or cancel it." /> : null; };
