import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useApp } from '@/lib/store';
import { SERVER } from '@/lib/format';
import { ErrorNote, Field, Note, Row, Segments, Tag, Todo, useWide } from '@/components/common/bits';
import { connectSide, Disconnect, Remember, SaveConnection, SavedList, useIdle } from '@/components/connections/saved';
import { Dots, Waiting } from '@/components/common/pixels';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const REMEMBER = ['kind', 'host', 'port', 'user', 'authSource', 'replicaSet', 'tls'];
const forms = { source: { mode: 'form', kind: 'local', host: 'localhost', port: '27017' }, target: { mode: 'form', kind: 'atlas', host: '', port: '27017' }, new: { mode: 'form', kind: 'local', host: 'localhost', port: '27017' } };
for (const side of ['source', 'target', 'new']) try { Object.assign(forms[side], JSON.parse(localStorage.getItem(`form-${side}`)) ?? {}); } catch { /* storage may be off */ }

function address(f) {
  if (f.mode === 'paste') return f.uri ?? '';
  const login = f.user ? `${encodeURIComponent(f.user)}:${encodeURIComponent(f.password ?? '')}@` : '';
  const host = (f.host ?? '').trim().replace(/^mongodb(\+srv)?:\/\//, '').replace(/\/.*$/, '');
  if (f.kind === 'atlas') return `mongodb+srv://${login}${host}/`;
  const q = new URLSearchParams();
  if (f.user) q.set('authSource', f.authSource || 'admin');
  if (f.replicaSet) q.set('replicaSet', f.replicaSet.trim());
  if (f.tls) q.set('tls', 'true');
  const hosts = host.split(',').map((x) => (x.includes(':') ? x.trim() : `${x.trim()}:${f.port || 27017}`)).join(',');
  return `mongodb://${login}${hosts}/${q.size ? `?${q}` : ''}`;
}

const GUIDE = {
  local: ['Is MongoDB on this computer?', ['Leave the server name as localhost and the port as 27017. That\'s how MongoDB is set up unless someone changed it.', 'Leave the username and password empty, unless you added a user yourself.', 'Press Connect. If nothing answers, MongoDB probably isn\'t running.']],
  server: ['What to ask for', ['The server\'s name or IP address, and its port. The port is almost always 27017.', 'A username and password. Reading is enough to explore, back up and export.', 'Whether it\'s part of a replica set or needs a secure connection. Both are under More settings.']],
  atlas: ['Where to find this in Atlas', ['Open your cluster, press Connect, then Drivers. Copy the part of the address after the @ sign.', 'Use a database user\'s name and password. You\'ll find them under Database Access. They aren\'t your Atlas login.', 'Under Network Access, add your IP address. Without it, Atlas refuses the connection.']],
  paste: ['Which address?', ['Use the one your app already uses. It\'s often called MONGODB_URI, in a file named .env.', 'It starts with mongodb:// or mongodb+srv://.', 'Replace <password> with the real password. Characters such as @ or / in it have to be URL-encoded.']],
};
const TROUBLE = {
  local: [['Nothing answers', 'MongoDB may not be running. On Windows, open Services and look for MongoDB. On a Mac or Linux, start it the way you installed it.'], ['Wrong username or password', 'Look under More settings. The login database is almost always admin.']],
  server: [['Nothing answers', 'A firewall may be blocking the port, or the server only accepts connections from itself. Whoever runs it can allow your address.'], ['It answers, then stops', 'A replica set may give out addresses your computer can\'t reach. You\'ll be offered a direct connection.'], ['It wants a secure connection', 'Turn on TLS under More settings.']],
  atlas: [['Nothing answers', 'Your IP address probably isn\'t on the list yet. Add it in Atlas, under Network Access, and wait a minute.'], ['Wrong username or password', 'Use the database user from Database Access, not the email address you sign in to Atlas with.'], ['The cluster is paused', 'Atlas pauses free clusters that aren\'t used for a while. Press Resume there first.']],
  paste: [['The address isn\'t accepted', 'Check that you copied all of it, without quotes or spaces around it.'], ['Wrong username or password', 'If the user was made in the admin database, add authSource=admin to the end of the address.']],
};
/** Saved connections, and a way to add one. */
export function ConnectPanel({ side }) {
  const saved = useIdle();
  return (
    <div className="grid gap-6">
      {saved.length > 0 ? <section aria-label="Saved connections" className="grid gap-4"><h3 className="font-semibold">Saved connections</h3><SavedList list={saved} side={side} /></section> : <p className="text-muted-foreground">Connect to a server to begin.</p>}
      <div><AddConnection side={side} variant={saved.length ? 'outline' : 'default'} /></div>
    </div>
  );
}

/** A button that opens the form for a new connection. `side` is where to connect, unless `to` picks a side at the last moment. */
export function AddConnection({ side = 'new', to, onDone, children = 'New connection', ...props }) {
  const [open, setOpen] = useState(false);
  return <><Button {...props} onClick={() => setOpen(true)}><Plus aria-hidden="true" />{children}</Button>{open && <NewConnection side={side} to={to} onClose={() => setOpen(false)} onDone={onDone} />}</>;
}

/** The form for a new connection, with some help next to it. */
export function NewConnection({ side = 'new', to, about = 'Connecting only looks. Nothing on the server is changed.', onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-5xl">
        <DialogHeader><DialogTitle>New connection</DialogTitle><DialogDescription>{about}</DialogDescription></DialogHeader>
        <ConnectForm side={side} to={to} busy={busy} setBusy={setBusy} onClose={onClose} onDone={(info) => { onClose(); onDone?.(info); }} />
      </DialogContent>
    </Dialog>
  );
}

function ConnectForm({ side, to, busy, setBusy, onClose, onDone }) {
  const wide = useWide(62);
  const [f, setF] = useState(() => ({ ...forms[side] }));
  const [error, setError] = useState(null);
  const trouble = useRef(null);
  useEffect(() => { if (error) trouble.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  // Kept outside the form too, so nothing typed is lost when it's closed.
  const edit = (patch) => setF((old) => { const next = { ...old, ...patch }; forms[side] = next; return next; });
  const field = (key, label, hint, props) => <Field label={label} hint={hint} value={f[key] ?? ''} onChange={(e) => edit({ [key]: e.target.value })} {...props} />;
  async function connect(direct) {
    setBusy(true); setError(null);
    try {
      const info = await connectSide(to?.() ?? side, { uri: address(f), direct, save: f.name?.trim() || undefined, remember: f.name?.trim() ? f.keep !== false : undefined });
      if (f.mode === 'form') try { localStorage.setItem(`form-${side}`, JSON.stringify(Object.fromEntries(REMEMBER.map((k) => [k, f[k]])))); } catch { /* fine */ }
      forms[side] = { ...f, password: '', uri: '', name: '' };
      onDone?.(info);
    } catch (e) { setError(e); setBusy(false); }
  }
  const kind = f.mode === 'paste' ? 'paste' : f.kind;
  const [question, tips] = GUIDE[kind];
  const fields = (
    <div className="grid content-start gap-5">
      <Segments label="How to enter the server" value={f.mode} onChange={(mode) => edit({ mode })} options={[['form', 'Fill in a form'], ['paste', 'Paste an address']]} />
      {f.mode === 'paste' ? field('uri', 'Connection address', 'It may contain your password, so it\'s hidden as you type.', { type: 'password', placeholder: 'mongodb://… or mongodb+srv://…' }) : (
        <>
          <div className="grid gap-2"><p className="font-medium">Where is it?</p>
            <Segments label="Where is it?" value={f.kind} onChange={(kind) => edit({ kind, host: kind === 'local' ? 'localhost' : f.host === 'localhost' ? '' : f.host })} options={[['local', 'This computer'], ['server', 'Another server'], ['atlas', 'Atlas']]} /></div>
          {f.kind === 'atlas' ? field('host', 'Cluster address', 'In Atlas, press Connect on your cluster, then Drivers. Copy the part after the @ sign.', { placeholder: 'cluster0.ab1cd.mongodb.net' })
            : <div className="grid grid-cols-[2fr_1fr] gap-4">{field('host', 'Server name or IP')}{field('port', 'Port', null, { inputMode: 'numeric' })}</div>}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-4">{field('user', 'Username')}{field('password', 'Password', null, { type: 'password' })}</div>
          {f.kind !== 'atlas' && <>
            <p className="text-sm text-muted-foreground">No username or password on your server? Leave them empty.</p>
            <Accordion type="single" collapsible defaultValue={f.replicaSet || f.tls ? 'more' : undefined} className="border-y"><AccordionItem value="more"><AccordionTrigger>More settings</AccordionTrigger>
              <AccordionContent className="grid gap-5 px-1 pt-1">
                {field('replicaSet', 'Replica set name', 'Only if your server is part of a replica set.', { placeholder: 'rs0' })}
                {field('authSource', 'Login database', 'Where the user was created. Almost always admin.', { placeholder: 'admin' })}
                <label className="flex items-center gap-3"><Checkbox checked={Boolean(f.tls)} onCheckedChange={(tls) => edit({ tls: tls === true })} />Use a secure (TLS) connection</label>
              </AccordionContent></AccordionItem></Accordion>
          </>}
        </>
      )}
      {field('name', 'Save it as', 'Optional. Next time you can connect with one click.', { placeholder: 'For example, Shop live server', maxLength: 60 })}
      {f.name?.trim() && (f.mode === 'paste' || f.user) && <Remember value={f.keep !== false} onChange={(keep) => edit({ keep })} />}
      <div ref={trouble} className="scroll-mb-24 empty:hidden"><ErrorNote error={error}>{error?.direct && <Button variant="outline" onClick={() => connect(error.direct)} type="button">Connect directly to {error.direct}</Button>}</ErrorNote></div>
    </div>
  );
  return (
    <form className="grid gap-6" onSubmit={(e) => { e.preventDefault(); if (!busy) connect(); }}>
      <div className={wide ? 'grid grid-cols-[minmax(0,1fr)_21rem] gap-8' : 'grid gap-8'}>{fields}
        <aside aria-label="Help with connecting" className="grid content-start gap-5 self-start border bg-raised p-6">
        {busy ? <Waiting kind="connect">Talking to the server…</Waiting>
          : error ? <><h3 className="display text-xl">If it doesn't connect</h3><dl className="grid gap-4">{TROUBLE[kind].map(([t, d]) => <div key={t}><dt className="font-medium">{t}</dt><dd className="text-muted-foreground">{d}</dd></div>)}</dl></>
            : <><h3 className="display text-xl">{question}</h3><Todo items={tips} /></>}
      </aside></div>
      <Row className="sticky -bottom-6 -mx-6 -mb-6 justify-end border-t bg-background px-6 py-4 shadow-[0_1.5rem_0_var(--background)]"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Go back</Button><Button type="submit" disabled={busy} aria-busy={busy}>{busy ? <><Dots />Connecting…</> : error ? 'Try again' : 'Connect'}</Button></Row>
    </form>
  );
}

/** What kind of server it is, in a few words. */
export const describe = (i) => `${SERVER[i.type]}${i.setName ? ` "${i.setName}"` : ''}, MongoDB ${i.version}`;
export function ServerCard({ side }) {
  const info = useApp()[side];
  const saved = useIdle();
  const source = side === 'source';
  return (
    <section aria-label={source ? 'Copy from' : 'Copy to'} className="grid content-start gap-5 bg-background py-8 px-10">
      <div className="flex items-center justify-between gap-3"><Tag side={side}>{source ? 'Copy from' : 'Copy to'}</Tag><span className="caps text-muted-foreground">{source ? 'Only read' : 'Receives the copy'}</span></div>
      {info ? <>
        <div><h3 className="display text-2xl break-words">{info.label}</h3>{info.label !== info.address && <p className="break-all text-muted-foreground">{info.address}</p>}</div>
        <Note kind="good" title="Connected" detail={`${describe(info)}.`}>{info.direct && <p>Connected directly to this one member. If another member takes over, you'll need to reconnect.</p>}</Note>
        <Row className="gap-x-6"><Disconnect side={side} variant="outline">Use a different server</Disconnect><SaveConnection side={side} /></Row>
      </> : <><p className="text-muted-foreground">{source ? 'The server that has your data now. It\'s only ever read, never changed.' : 'The server that will receive the copy.'}</p>{saved.length > 0 && <SavedList list={saved} side={side} />}<div><AddConnection side={side} variant={saved.length ? 'outline' : 'default'} /></div></>}
    </section>
  );
}
