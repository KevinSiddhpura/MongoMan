import { Database } from 'lucide-react';
import { get, go, set, useApp } from '@/lib/store';
import { SERVER } from '@/lib/format';
import { Intro, Row, Section } from '@/components/common/bits';
import { Disconnect, freeSide, SaveConnection, SavedList } from '@/components/connections/saved';
import { AddConnection } from '@/components/connections/server';
import { Button } from '@/components/ui/button';

const explore = (side) => { set({ side: { ...get().side, explore: side } }); go('explore'); };

/** Every server in one place: the ones that are open, the ones that are saved, and a button to add one. */
export function ConnectionsPage() {
  const app = useApp();
  const { saved } = app;
  const loose = ['source', 'target'].filter((s) => app[s] && !app[s].saved);
  const open = ['source', 'target'].filter((s) => app[s]).length;
  return (
    <>
      <Intro title={<>Your <span className="text-to">connections</span></>} art="connect" action={<AddConnection to={freeSide} />}>Open, name and remove your servers. Two can be connected at the same time, and opening a third replaces the first.</Intro>
      {loose.length > 0 && <Section title="Connected, not saved" short="Not saved">
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">{loose.map((side) => (
          <li key={side} className="grid content-between gap-4 rounded-lg border border-input bg-background p-4">
            <div className="flex items-start gap-3"><Database className="mt-1 size-4 shrink-0 text-good" aria-hidden="true" /><div className="min-w-0"><p className="font-semibold break-all">{app[side].address}</p><p className="text-sm text-muted-foreground">{SERVER[app[side].type]}, MongoDB {app[side].version}</p><p className="text-sm text-good">Connected</p></div></div>
            <Row className="gap-x-5"><Button size="sm" variant="outline" aria-label={`Open ${app[side].address}`} onClick={() => explore(side)}>Open</Button><SaveConnection side={side} /><Disconnect side={side} /></Row>
          </li>))}</ul>
      </Section>}
      <Section title="Saved" meta={`${saved.length} saved, ${open} connected`}>{saved.length > 0 ? <SavedList action="Open" side={freeSide} onOpen={explore} manage className="grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))]" /> : <p className="text-muted-foreground">Nothing here yet. Give a connection a name, and next time it's one click away.</p>}</Section>
    </>
  );
}
