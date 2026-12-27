import { useEffect } from 'react';
import { explore, loadSaved, useApp } from '@/lib/store';
import { SERVER } from '@/lib/format';
import { Intro, Panes, Screen, Section } from '@/components/common/bits';
import { CopyAddress } from '@/components/connections/copy';
import { LayoutSwitch, SavedList, ServerLine } from '@/components/connections/list';
import { Disconnect, freeSide, SaveConnection } from '@/components/connections/saved';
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
      <Intro title={<>Your <span className="text-to">connections</span></>} art="connect" action={<AddConnection to={freeSide} />}>Open, name, group and remove your servers. A saved one stays connected until you disconnect it or close MongoMan, so coming back to it is instant.</Intro>
      <Panes><div>
      {loose.length > 0 && <Section title="Connected, not saved">
        <ul className="border">{loose.map((side) => (
          <ServerLine key={side} name={app[side].address} text={`${SERVER[app[side].type]}, MongoDB ${app[side].version}`} on>
            <Button size="sm" variant="outline" aria-label={`Open ${app[side].address}`} onClick={() => explore(side)}>Open</Button>
            <SaveConnection side={side} variant="ghost" size="sm" /><Disconnect side={side} variant="ghost" size="sm" /><CopyAddress which={{ side }} name={app[side].address} hasPassword={app[side].login} />
          </ServerLine>))}</ul>
      </Section>}
      <Section title="Saved" meta={<div className="flex items-center gap-5"><span>{saved.length} saved, {open} connected</span>{saved.length > 0 && <LayoutSwitch />}</div>}>{saved.length > 0 ? <SavedList action="Open" side={freeSide} onOpen={explore} manage /> : <p className="text-muted-foreground">Nothing here yet. Give a connection a name, and next time it's one click away.</p>}</Section>
      </div></Panes>
    </Screen>
  );
}
