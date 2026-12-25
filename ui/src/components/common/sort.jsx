import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from 'cn';
import { nextSort, sorted } from '@/lib/sort';
import { TableHead } from '@/components/ui/table';

/** Puts a table's rows in the order of the column somebody pressed. `values` says for each column what to compare. A column that's gone no longer counts. */
export function useSort(rows, values) {
  const [pressed, setPressed] = useState(null);
  const now = pressed && Object.hasOwn(values, pressed.key) ? pressed : null;
  return [now ? sorted(rows, values[now.key], now.down) : rows, { now, press: (key) => setPressed(nextSort(now, key)) }];
}

/** The heading of a column that can be sorted by. `right` is for numbers, which line up on the right. */
export function SortHead({ sort, by, right, className, children }) {
  const on = sort.now?.key === by;
  const Icon = !on ? ChevronsUpDown : sort.now.down ? ArrowDown : ArrowUp;
  return (
    <TableHead aria-sort={on ? (sort.now.down ? 'descending' : 'ascending') : undefined} className={cn(right && 'text-right', className)}>
      <button type="button" onClick={() => sort.press(by)} className={cn('-mx-1 inline-flex min-h-8 items-center gap-1 rounded-sm px-1 transition-colors hover:bg-muted', right && 'flex-row-reverse')}>{children}<Icon className={cn('size-3.5 shrink-0', !on && 'text-muted-foreground opacity-60')} aria-hidden="true" /></button>
    </TableHead>
  );
}
