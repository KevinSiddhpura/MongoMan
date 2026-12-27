import { useState } from 'react';
import { Database, Pencil, Trash2 } from 'lucide-react';
import { cn } from 'cn';
import { api, ask, forgetSource, get, loadSaved, poll, set, showError, tell, useApp } from '@/lib/store';
import { Act, ErrorNote, Field, Row } from '@/components/common/bits';
import { Dots, Stream } from '@/components/common/pixels';
import { CopyAddress } from '@/components/connections/copy';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Whether the password is still known after closing the app. */
export function Remember({ value, onChange }) {
  return <label className="flex items-start gap-3"><Checkbox className="mt-1" checked={value} onCheckedChange={(v) => onChange(v === true)} /><span>Remember the password<span className="block text-sm text-muted-foreground">It's encrypted, and only your own sign-in on this computer can unlock it.</span></span></label>;
}

/** Connects one side, then shows it. */
export async function connectSide(side, body) {
  const info = await api('connect', { side, ...body });
  if (side === 'source') forgetSource();
  set({ [side]: info, message: `Connected to ${info.label}` });
  loadSaved();
  if (info.problem) showError(info.problem);
  return info;
}
/** With `stay` it only makes room for another server. A saved one stays connected. */
export function Disconnect({ side, stay, children = 'Disconnect', ...props }) {
  return <Act variant="link" onError={showError} onAct={async () => { await api('disconnect', { side, stay }); set({ [side]: null }); if (side === 'source') forgetSource(); loadSaved(); }} {...props}>{children}</Act>;
}

/** `remember` is whether the password is remembered now, or left out when there's none. */
function NameDialog({ title, about, start = '', remember, onSave, onClose }) {
  const [keep, setKeep] = useState(remember);
  const [name, setName] = useState(start);
  const [error, setError] = useState(null);
  const save = async () => { setError(null); const r = await onSave(name, keep); loadSaved(); onClose(); if (r?.problem) showError(r.problem); };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{about}</DialogDescription></DialogHeader>
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save().catch(setError); }}>
          <Field label="Name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          {keep !== undefined && <Remember value={keep} onChange={setKeep} />}
          <ErrorNote error={error} />
          <Row className="justify-end"><Button type="button" variant="outline" onClick={onClose}>Go back</Button><Button type="submit" disabled={!name.trim()}>Save</Button></Row>
        </form>
      </DialogContent>
    </Dialog>
  );
}
/** Saves the connection that's open now, or renames it if it was saved before. */
export function SaveConnection({ side, ...props }) {
  const app = useApp();
  const info = app[side];
  const entry = app.saved.find((c) => c.id === info.saved);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="link" onClick={() => setOpen(true)} {...props}>{info.saved ? 'Edit' : 'Save this connection'}</Button>
      {open && <NameDialog title={info.saved ? 'Edit this connection' : 'Save this connection'} about="The name is only used in this app." remember={info.saved ? (entry?.hasPassword ? entry.remembered : undefined) : info.login ? true : undefined} start={info.saved ? info.label : ''} onClose={() => setOpen(false)}
        onSave={async (name, remember) => { const r = await (info.saved ? api('connections/rename', { id: info.saved, name, remember }) : api('connections/save', { side, name, remember })); await poll(); tell('Connection saved'); return r; }} />}
    </>
  );
}

/** `via` connects in another way than to one of the two sides. */
export function OpenDialog({ entry, side, first, onClose, onOpen, via }) {
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState(first);
  const [busy, setBusy] = useState(false);
  const connect = async (direct) => {
    setBusy(true); setError(null);
    const body = { password, direct, ...(entry.hasPassword && { remember: keep }) };
    try { await (via ? via(body) : connectSide(side, { saved: entry.id, ...body })); onClose(); onOpen?.(side); } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle className="break-words">Connect to {entry.name}</DialogTitle><DialogDescription>{entry.hasPassword ? `Type the password for ${entry.user}.` : entry.address}</DialogDescription></DialogHeader>
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (!busy) connect(); }}>
          {entry.hasPassword && <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          {entry.hasPassword && <Remember value={keep} onChange={setKeep} />}
          <ErrorNote error={error}>{error?.direct && <Button type="button" variant="outline" onClick={() => connect(error.direct)}>Connect directly to {error.direct}</Button>}</ErrorNote>
          <Row className="justify-end"><Button type="button" variant="outline" onClick={onClose}>Go back</Button><Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? <><Dots />Connecting…</> : error ? 'Try again' : 'Connect'}</Button></Row>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Saved connections that aren't open at the moment. */
export function useIdle() {
  const { saved, source, target } = useApp();
  return saved.filter((c) => ![source?.saved, target?.saved].includes(c.id));
}

/** The saved connections, each one click away. `side` may be a function that picks where to connect. `slim` is one line each, with the connected ones first. */
export function SavedList({ side, onOpen, action = 'Connect', list, manage, slim }) {
  const { saved, source, target } = useApp();
  const [dialog, setDialog] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [opening, setOpening] = useState(null);
  const where = (c) => (typeof side === 'function' ? side(c) : side);
  const open = (c) => [['source', source], ['target', target]].filter(([, info]) => info?.saved === c.id).map(([s]) => s);
  const shown = list ?? (slim ? [...saved].sort((a, b) => open(b).length - open(a).length) : saved);
  return (
    <>
      <ul className={slim ? '' : 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3'}>
        {shown.map((c) => {
          const live = open(c);
          const connected = live.length > 0 || c.open?.length > 0; // It can also be connected without being on either side.
          return (
            <li key={c.id} className={slim ? 'relative flex items-center justify-between gap-3 border-t py-2.5 first:border-t-0' : 'relative grid content-between gap-3 rounded-lg border border-input bg-background p-3'}>
              <div className="flex min-w-0 items-start gap-3"><Database className={cn('mt-1 size-4 shrink-0', connected ? 'text-good' : 'text-from')} aria-hidden="true" />
                <div className="min-w-0"><p className="font-semibold break-words">{c.name}</p>{!(slim && connected) && <p className="text-sm break-all text-muted-foreground">{c.user && `${c.user} at `}{c.address}</p>}{connected && <p className="text-sm text-good">Connected</p>}</div></div>
              <Row className="gap-1">
                <Act size="sm" variant="outline" className="mr-auto" busy="Connecting…" aria-label={action !== 'Connect' ? `${action} ${c.name}` : connected ? `Use ${c.name}` : `Connect to ${c.name}`} onAct={async () => {
                  if (onOpen && live.length) return onOpen(live[0]);
                  const s = where(c);
                  if (c.needsPassword) return setDialog({ entry: c, side: s });
                  setOpening(c.id);
                  try { await connectSide(s, { saved: c.id }); } catch (error) { loadSaved(); return setDialog({ entry: c, side: s, first: error }); } finally { setOpening(null); }
                  return onOpen?.(s);
                }}>{action === 'Connect' && connected ? 'Use this one' : action}</Act>
                {manage && live.map((s) => <Disconnect key={s} side={s} variant="ghost" size="sm" aria-label={`Disconnect ${c.name}`} />)}
                {manage && connected && !live.length && <Act size="sm" variant="ghost" aria-label={`Disconnect ${c.name}`} onError={showError} onAct={async () => { await api('connections/close', { id: c.id }); await loadSaved(); }}>Disconnect</Act>}
                {!slim && <><CopyAddress which={{ id: c.id }} name={c.name} hasPassword={c.hasPassword} />
                <Button size="icon" variant="ghost" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => setRenaming(c)}><Pencil aria-hidden="true" /></Button>
                <Button size="icon" variant="ghost" aria-label={`Remove ${c.name}`} title="Remove" onClick={() => ask(`Remove ${c.name} from the list?`, 'The saved name, address and password are removed, and so are its searches and automatic backup schedules. The server, its data and the backups you have aren\'t touched.', 'Remove', async () => { await api('connections/remove', { id: c.id }); await loadSaved(); await poll(); tell('Connection removed'); }, true)}><Trash2 aria-hidden="true" /></Button></>}
              </Row>
              {opening === c.id && <Stream />}
            </li>);
        })}
      </ul>
      {dialog && <OpenDialog {...dialog} onOpen={onOpen} onClose={() => setDialog(null)} />}
      {renaming && <NameDialog title="Edit this connection" about="The name is only used in this app." start={renaming.name} remember={renaming.hasPassword && !renaming.needsPassword ? renaming.remembered : undefined} onClose={() => setRenaming(null)} onSave={async (name, remember) => { const r = await api('connections/rename', { id: renaming.id, name, remember }); await poll(); tell('Connection saved'); return r; }} />}
    </>
  );
}
/** Where a server opened from the home page goes: an empty side if there is one, and otherwise the source. The side it was on before is better, because it's still connected there. */
export function freeSide(c) {
  const now = get();
  const empty = ['source', 'target'].filter((s) => !now[s]);
  return empty.find((s) => c?.open?.includes(s)) ?? empty[0] ?? 'source';
}
