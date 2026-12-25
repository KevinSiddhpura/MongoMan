import { Check } from 'lucide-react';
import { num } from '@/lib/format';
import { Fold } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

/** The result for every collection. What needs a look comes first. `heads` names the two sides. */
export function Differences({ results, heads, name = (x) => x.to }) {
  const [rows, sort] = useSort([...results.filter((x) => x.problems.length), ...results.filter((x) => !x.problems.length)], { to: name, source: (x) => x.sourceCount, target: (x) => x.targetCount, problems: (x) => x.problems.length });
  return (
    <Table><TableHeader><TableRow><SortHead sort={sort} by="to">Collection</SortHead><SortHead sort={sort} by="source" right>{heads[0]}</SortHead><SortHead sort={sort} by="target" right>{heads[1]}</SortHead><SortHead sort={sort} by="problems">Result</SortHead></TableRow></TableHeader>
      <TableBody>{rows.map((x) => <TableRow key={x.to}><TableCell className="break-all whitespace-normal">{name(x)}</TableCell><TableCell className="text-right tabular-nums">{num(x.sourceCount)}</TableCell><TableCell className="text-right tabular-nums">{num(x.targetCount)}</TableCell>
        <TableCell className="whitespace-normal">{!x.problems.length ? <span className="flex items-center gap-2"><Check className="size-4 text-good" aria-hidden="true" />Match</span> : <div className="grid gap-2">{x.problems.map((t) => <span key={t}>{t}</span>)}{x.hint && <span className="text-sm text-muted-foreground">{x.hint}</span>}{x.examples.length > 0 && <Fold title="Show examples"><ul className="text-sm">{x.examples.map((e) => <li key={e.kind + e.id} className="break-all">{e.kind}: {e.id}</li>)}</ul></Fold>}</div>}</TableCell></TableRow>)}</TableBody></Table>
  );
}
