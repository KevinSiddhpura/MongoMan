import { useId, useState } from 'react';
import { api, go, poll, set } from '@/lib/store';
import { Act, ErrorNote, Field, Row } from '@/components/common/bits';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const SHORTEST = 8;
export const noLock = { on: false, password: '', again: '' };
/** Whether a lock can be used the way it's filled in. `kept` means there's already a password. */
export const lockReady = (lock, kept = false) => !lock.on || (kept && !lock.password && !lock.again) || (lock.password.length >= SHORTEST && lock.password === lock.again);

/** The choice to lock a new backup, with its password typed twice. */
export function LockFields({ value, onChange, kept = false, children }) {
  const id = useId();
  const edit = (patch) => onChange({ ...value, ...patch });
  const differs = value.again && value.password !== value.again;
  return (
    <div className="grid gap-4">
      <label className="flex items-start gap-3"><Checkbox className="mt-1" checked={value.on} onCheckedChange={(on) => edit({ on: on === true })} aria-describedby={`${id}-about`} /><span><span className="font-medium">Lock it with a password</span><span id={`${id}-about`} className="block text-sm text-muted-foreground">Nobody can read the backup without it, not even with the file in their hands.</span></span></label>
      {value.on && <>
        <div className="grid grid-cols-2 gap-5">
          <Field label={kept ? 'New password' : 'Password'} type="password" autoComplete="new-password" value={value.password} onChange={(e) => edit({ password: e.target.value })} hint={kept ? 'Leave it empty to keep the one you have.' : `${SHORTEST} characters or more.`} />
          <Field label="Type it again" type="password" autoComplete="new-password" value={value.again} onChange={(e) => edit({ again: e.target.value })} hint={differs ? 'These two aren\'t the same yet.' : undefined} />
        </div>
        <p className="text-sm"><strong>Write this password down somewhere safe.</strong> <span className="text-muted-foreground">If it's lost, the backup is lost too. MongoMan can't open it for you, and neither can anybody else.</span> {children}</p>
      </>}
    </div>
  );
}

const WORK = {
  check: { title: 'Check this backup?', text: 'All of it is read and compared with its checksums, so you know it can be restored. Nothing is changed.', yes: 'Check it' },
  unlock: { title: 'Save an unlocked copy?', text: 'An ordinary backup is saved next to the locked one. Anyone who gets that file can read your data.', yes: 'Save the copy' },
};
/** Starts something with a backup that needs its password first. `work` is { name, backup }, or null when closed. */
export function BackupDialog({ work, onClose }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const words = work && WORK[work.name];
  const close = () => { setPassword(''); setError(null); onClose(); };
  const start = async () => { setError(null); await startWork(work.name, work.backup, password); close(); };
  return (
    <Dialog open={Boolean(work)} onOpenChange={(o) => !o && close()}>
      {words && <DialogContent>
        <DialogHeader><DialogTitle>{words.title}</DialogTitle><DialogDescription>{words.text}</DialogDescription></DialogHeader>
        <p className="font-medium break-all">{work.backup.name}</p>
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (password) start().catch(setError); }}>
          <Field label="Password of this backup" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          <ErrorNote error={error} />
          <Row className="justify-end"><Button type="button" variant="outline" onClick={close}>Go back</Button><Act type="button" disabled={!password} busy="Opening…" onError={setError} onAct={start}>{words.yes}</Act></Row>
        </form>
      </DialogContent>}
    </Dialog>
  );
}
export async function startWork(name, backup, password) {
  set({ task: await api(`backup/${name}`, { file: backup.file, password }) });
  go('backup');
  await poll();
}
