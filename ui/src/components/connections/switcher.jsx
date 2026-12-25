import { useRef, useState } from 'react';
import { ChevronDown, Database, Plus, Settings2 } from 'lucide-react';
import { ask, get, go, loadSaved, useApp } from '@/lib/store';
import { Dots } from '@/components/common/pixels';
import { connectSide, OpenDialog, useIdle } from '@/components/connections/saved';
import { ConnectForm } from '@/components/connections/server';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const Name = ({ title, text }) => <span className="min-w-0"><span className="block font-medium break-words">{title}</span>{text !== title && <span className="block text-sm break-all text-muted-foreground">{text}</span>}</span>;

/** Moves between connections without leaving the page. */
export function Switcher({ side, onSide }) {
  const app = useApp();
  const idle = useIdle();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [adding, setAdding] = useState(null);
  // An empty place first. Otherwise the server you're not looking at makes room, so going back stays instant,
  // unless a backup, comparison or other work is using it.
  const room = () => {
    const now = get();
    const other = side === 'source' ? 'target' : 'source';
    return now[other] && now.task?.status === 'running' && [now.task.side].flat().includes(other) ? side : other;
  };
  /** Says so first if that would undo a move that's being set up. */
  const make = (run) => {
    const s = room();
    const { [s]: old, items, job } = get();
    if (old && items && !job) ask('Use another server for your move?', `You're setting up a move, and ${old.label} is part of it. Switching disconnects it. ${s === 'source' ? 'You\'d have to choose the collections again.' : 'The move would then go to the one you switch to.'}`, 'Switch anyway', () => run(s));
    else run(s);
  };
  const open = async (entry, s) => {
    if (entry.needsPassword) return setDialog({ entry, side: s });
    setBusy(true);
    try { await connectSide(s, { saved: entry.id }); onSide(s); } catch (first) { loadSaved(); setDialog({ entry, side: s, first }); } finally { setBusy(false); }
    return undefined;
  };
  // Waits for the menu to close, so it can't take the focus back from a dialog.
  const button = useRef(null);
  // After the dialog has put the focus back where it thinks it was.
  const close = (hide) => () => { hide(); setTimeout(() => button.current?.focus(), 50); };
  const later = (f) => () => setTimeout(f);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button ref={button} variant="outline" size="sm" disabled={busy} aria-busy={busy}>{busy ? <><Dots />Connecting…</> : <>Switch connection<ChevronDown aria-hidden="true" /></>}</Button></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup><DropdownMenuLabel>Connected</DropdownMenuLabel>
            {['source', 'target'].filter((s) => app[s]).map((s) => <DropdownMenuCheckboxItem key={s} checked={s === side} onSelect={() => onSide(s)}><Database className="text-good" aria-hidden="true" /><Name title={app[s].label} text={app[s].address} /></DropdownMenuCheckboxItem>)}</DropdownMenuGroup>
          {idle.length > 0 && <DropdownMenuGroup><DropdownMenuSeparator /><DropdownMenuLabel>Saved</DropdownMenuLabel>
            {idle.map((c) => <DropdownMenuItem key={c.id} onSelect={later(() => make((s) => open(c, s)))}><Database className="text-from" aria-hidden="true" /><Name title={c.name} text={c.address} /></DropdownMenuItem>)}</DropdownMenuGroup>}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={later(() => make(setAdding))}><Plus aria-hidden="true" />New connection</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go('connections')}><Settings2 aria-hidden="true" />Manage connections</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && <OpenDialog {...dialog} onOpen={onSide} onClose={close(() => setDialog(null))} />}
      {adding && <NewConnection to={adding} onSide={onSide} onClose={close(() => setAdding(null))} />}
    </>
  );
}
function NewConnection({ to, onSide, onClose }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>New connection</DialogTitle><DialogDescription>You'll see its databases as soon as it's connected.</DialogDescription></DialogHeader>
        <ConnectForm side="new" to={() => to} onDone={() => { onClose(); onSide(to); }} />
      </DialogContent>
    </Dialog>
  );
}
