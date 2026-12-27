import { useEffect } from 'react';
import { useApp } from '@/lib/store';
import { Row } from '@/components/common/bits';
import { Mark, SaveConnection } from '@/components/connections/saved';
import { ConnectPanel, describe } from '@/components/connections/server';
import { Switcher } from '@/components/connections/switcher';

/** The server a page works with, and a way to switch to another one. With none connected, it asks for one.
 *  `prefer` is the side to begin with when nothing was picked yet. */
export function ServerPicker({ side, onSide, prefer = 'source', label }) {
  const app = useApp();
  const first = [prefer, 'source', 'target'].find((s) => app[s]);
  const valid = Boolean(app[side]);
  useEffect(() => { if (!valid && first) onSide(first); }, [valid, first]);
  if (!first) return <ConnectPanel side={prefer} />;
  const info = app[valid ? side : first];
  return (
    <section aria-label={label} className="grid gap-3">
      <h3 className="font-semibold">{label}</h3>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border bg-background px-4 py-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3"><Mark on className="mt-2" />
          <div className="min-w-0"><p className="font-semibold break-words">{info.label}</p><p className="text-sm break-words text-muted-foreground">{info.label !== info.address && `${info.address}. `}{describe(info)}{!info.writable && ', read-only'}</p></div></div>
        <Row className="gap-x-5">{valid && !info.saved && <SaveConnection side={side} />}<Switcher side={side} onSide={onSide} /></Row>
      </div>
    </section>
  );
}
