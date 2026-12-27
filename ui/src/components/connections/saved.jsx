import { useId, useState } from 'react';
import { cn } from 'cn';
import { api, forgetSource, get, loadSaved, poll, set, showError, tell, useApp } from '@/lib/store';
import { Act, ErrorNote, Field, Row } from '@/components/common/bits';
import { Dots } from '@/components/common/pixels';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Whether a server is connected, as a small square. The words are always next to it. */
export const Mark = ({ on, className }) => <span aria-hidden="true" className={cn('size-2 shrink-0 border', on ? 'border-good bg-good' : 'border-input', className)} />;
/** Connections by group, as [name, list]. The ones without a group come first, under an empty name. */
export function byGroup(list) {
  const names = [...new Set(list.map((c) => c.group ?? ''))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return names.map((name) => [name, list.filter((c) => (c.group ?? '') === name)]);
}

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
export async function disconnect(side, stay) {
  await api('disconnect', { side, stay });
  set({ [side]: null });
  if (side === 'source') forgetSource();
  loadSaved();
}
export const Disconnect = ({ side, stay, children = 'Disconnect', ...props }) => <Act variant="link" onError={showError} onAct={() => disconnect(side, stay)} {...props}>{children}</Act>;

/** `remember` is whether the password is remembered now, or left out when there's none. `group` is the group it's in, or left out when it can't have one. */
export function NameDialog({ title, about, start = '', max = 60, group, remember, onSave, onClose }) {
  const { saved } = useApp();
  const groups = useId();
  const [within, setWithin] = useState(group);
  const [keep, setKeep] = useState(remember);
  const [name, setName] = useState(start);
  const [error, setError] = useState(null);
  const save = async () => { setError(null); const r = await onSave({ name, group: within, remember: keep }); await loadSaved(); onClose(); if (r?.problem) showError(r.problem); };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{about}</DialogDescription></DialogHeader>
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save().catch(setError); }}>
          <Field label="Name" maxLength={max} value={name} onChange={(e) => setName(e.target.value)} />
          {within !== undefined && <><Field label="Group (optional)" hint="Such as Production, or the name of a client. Servers with the same group are listed together." maxLength={40} list={groups} value={within} onChange={(e) => setWithin(e.target.value)} />
          <datalist id={groups}>{byGroup(saved).filter(([g]) => g).map(([g]) => <option key={g} value={g} />)}</datalist></>}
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
      {open && <NameDialog title={info.saved ? 'Edit this connection' : 'Save this connection'} about="The name and the group are only used in this app." group={entry?.group ?? ''} remember={info.saved ? (entry?.hasPassword ? entry.remembered : undefined) : info.login ? true : undefined} start={info.saved ? info.label : ''} onClose={() => setOpen(false)}
        onSave={async (body) => { const r = await (info.saved ? api('connections/rename', { id: info.saved, ...body }) : api('connections/save', { side, ...body })); await poll(); tell('Connection saved'); return r; }} />}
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

/** Where a server opened from the home page goes: an empty side if there is one, and otherwise the source. The side it was on before is better, because it's still connected there. */
export function freeSide(c) {
  const now = get();
  const empty = ['source', 'target'].filter((s) => !now[s]);
  return empty.find((s) => c?.open?.includes(s)) ?? empty[0] ?? 'source';
}
