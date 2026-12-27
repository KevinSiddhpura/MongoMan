import { useEffect } from 'react';
import { Database } from 'lucide-react';
import { explore, loadSaved, useApp } from '@/lib/store';
import { SERVER } from '@/lib/format';
import { Intro, Panes, Row, Screen, Section } from '@/components/common/bits';
import { CopyAddress } from '@/components/connections/copy';
import { Disconnect, freeSide, SaveConnection, SavedList } from '@/components/connections/saved';
import { AddConnection } from '@/components/connections/server';
import { Button } from '@/components/ui/button';

/** Every server in one place: the ones that are open, the ones that are saved, and a button to add one. */
export function ConnectionsPage() {
  const app = useApp();
  const { saved } = app;
  const loose = ['source', 'target'].filter((s) => app[s] && !app[s].saved);
  const open = loose.length + saved.filter((c) => c.open?.length).length;
  useEffect(() => { loadSaved(); }, []); // Health or an automatic backup may have connected one meanwhile.
  return (
    <Screen>
      <Intro title={<>Your <span className="text-to">connections</span></>} art="connect" action={<AddConnection to={freeSide} />}>Open, name and remove your servers. A saved one stays connected until you disconnect it or close MongoMan, so coming back to it is instant.</Intro>
      <Panes><div>
      {loose.length > 0 && <Section title="Connected, not saved">
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">{loose.map((side) => (
          <li key={side} className="grid content-between gap-3 rounded-lg border border-input bg-background p-3">
            <div className="flex items-start gap-3"><Database className="mt-1 size-4 shrink-0 text-good" aria-hidden="true" /><div className="min-w-0"><p className="font-semibold break-all">{app[side].address}</p><p className="text-sm text-muted-foreground">{SERVER[app[side].type]}, MongoDB {app[side].version}</p><p className="text-sm text-good">Connected</p></div></div>
            <Row className="gap-x-5"><Button size="sm" variant="outline" aria-label={`Open ${app[side].address}`} onClick={() => explore(side)}>Open</Button><SaveConnection side={side} /><Disconnect side={side} /><CopyAddress which={{ side }} name={app[side].address} hasPassword={app[side].login} /></Row>
          </li>))}</ul>
      </Section>}
      <Section title="Saved" meta={`${saved.length} saved, ${open} connected`}>{saved.length > 0 ? <SavedList action="Open" side={freeSide} onOpen={explore} manage /> : <p className="text-muted-foreground">Nothing here yet. Give a connection a name, and next time it's one click away.</p>}</Section>
      </div></Panes>
    </Screen>
  );
}
