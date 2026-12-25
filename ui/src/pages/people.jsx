import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Check } from 'lucide-react';
import { api, forgetSource, get, set, showError, tell, useApp } from '@/lib/store';
import { num, plural } from '@/lib/format';
import { Act, Bar, Chip, Choices, ErrorNote, Field, Intro, Note, Panes, Row, Screen, Section, Tag, Todo } from '@/components/common/bits';
import { SortHead, useSort } from '@/components/common/sort';
import { Waiting } from '@/components/common/pixels';
import { Disconnect } from '@/components/connections/saved';
import { describe, ServerCard } from '@/components/connections/server';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const PLAIN = { read: 'Read', readWrite: 'Read and change', dbOwner: 'Full control of', dbAdmin: 'Manage', userAdmin: 'Manage the users of' };
const EVERYTHING = { root: 'Full control of everything', readAnyDatabase: 'Read every database', readWriteAnyDatabase: 'Read and change every database', userAdminAnyDatabase: 'Manage all users', dbAdminAnyDatabase: 'Manage every database', clusterAdmin: 'Manage the server', clusterMonitor: 'See how the server is doing', backup: 'Make backups', restore: 'Restore backups' };
const says = ({ role, db, custom }) => (custom ? `${role} (custom role)` : db === 'admin' && EVERYTHING[role]) || (PLAIN[role] ? `${PLAIN[role]} ${db}` : `${role} on ${db}`);
// These can do nearly anything, so they're only copied when somebody ticks them.
const strong = (u) => u.roles.some((r) => !r.custom && r.db === 'admin' && ['root', '__system', 'dbOwner', 'userAdmin', 'userAdminAnyDatabase', 'clusterAdmin', 'restore'].includes(r.role));
const password = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (n) => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-_.~!*()'[n % 64]).join('');

/** Databases that have another name on the target, from the move that's set up or was just made. */
const renames = ({ job, rename }) => Object.fromEntries((job ? job.items.map((i) => [i.db, i.toDb]) : Object.entries(rename)).filter(([a, b]) => b?.trim() && a !== b.trim()));

function People({ list, ticked, onTicked }) {
  const free = list.users.filter((u) => !u.there);
  const [rows, sort] = useSort(list.users, { user: (u) => u.user, roles: (u) => u.roles.map(says).join(', '), there: (u) => (u.there ? 'Already there' : 'Not yet') });
  const all = free.length > 0 && free.every((u) => ticked.has(u.id));
  const flip = (id, on) => { const next = new Set(ticked); if (on) next.add(id); else next.delete(id); onTicked(next); };
  return (
    <Table>
      <TableHeader><TableRow>
        <TableHead className="w-14"><span className="flex min-h-9 items-center"><Checkbox aria-label="Copy every user" disabled={!free.length} checked={all || (ticked.size > 0 && 'indeterminate')} onCheckedChange={() => onTicked(new Set(all ? [] : free.map((u) => u.id)))} /></span></TableHead>
        <SortHead sort={sort} by="user">User</SortHead><SortHead sort={sort} by="roles">May do</SortHead><SortHead sort={sort} by="there">On the target</SortHead>
      </TableRow></TableHeader>
      <TableBody>{rows.map((u) => (
        <TableRow key={u.id}>
          <TableCell><span className="flex min-h-9 items-center"><Checkbox aria-label={`Copy ${u.user}`} disabled={u.there} checked={ticked.has(u.id)} onCheckedChange={(v) => flip(u.id, v === true)} /></span></TableCell>
          <TableCell className="min-w-36 break-words whitespace-normal"><span className="font-medium">{u.user}</span><span className="block text-sm text-muted-foreground">Logs in at {u.db}{u.before && `, ${u.before} on the source`}</span></TableCell>
          <TableCell className="min-w-48 whitespace-normal">{u.roles.length ? <ul>{u.roles.map((r) => <li key={`${r.db}.${r.role}`} className="break-words">{says(r)}</li>)}</ul> : 'Nothing'}{u.limited && <span className="block text-sm text-muted-foreground">Only from certain addresses. That's copied too.</span>}{strong(u) && <Chip className="mt-2">Powerful</Chip>}</TableCell>
          <TableCell>{u.there ? <span className="flex items-center gap-2"><Check className="size-4 text-good" aria-hidden="true" />Already there</span> : <span className="text-muted-foreground">Not yet</span>}</TableCell>
        </TableRow>
      ))}</TableBody>
    </Table>
  );
}

function Passwords({ users, typed, onTyped }) {
  const [show, setShow] = useState(false);
  return (
    <div className="grid gap-5">
      <Row className="gap-x-6"><Button size="sm" variant="outline" onClick={() => { onTyped({ ...typed, ...Object.fromEntries(users.map((u) => [u.id, password()])) }); setShow(true); }}>Make strong passwords for me</Button>
        <label className="flex items-center gap-3"><Checkbox checked={show} onCheckedChange={(v) => setShow(v === true)} />Show passwords</label></Row>
      <div className="grid gap-4">{users.map((u) => <Field key={u.id} label={`New password for ${u.user}`} hint={u.db === 'admin' ? undefined : `Logs in at ${u.db}`} type={show ? 'text' : 'password'} autoComplete="new-password" value={typed[u.id] ?? ''} onChange={(e) => onTyped({ ...typed, [u.id]: e.target.value })} />)}</div>
      <Note title="Write these down now" detail="MongoMan doesn't keep them, and they can't be shown again later." />
    </div>
  );
}

/** One of the two servers, and a way to pick another. */
const Server = ({ side, info }) => (
  <div className="grid gap-3 border border-input p-4"><div><Tag side={side}>{side === 'source' ? 'Copy from' : 'Copy to'}</Tag></div>
    <div><p className="font-semibold break-words">{info.label}</p><p className="text-sm break-words text-muted-foreground">{info.label !== info.address && `${info.address}. `}{describe(info)}</p></div>
    <div><Disconnect side={side} stay size="sm" variant="outline">Change server</Disconnect></div></div>
);

export function PeoplePage() {
  const app = useApp();
  const { source, target } = app;
  const both = Boolean(source && target);
  const rename = JSON.stringify(renames(app));
  const [round, setRound] = useState(0);
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [ticked, setTicked] = useState(new Set());
  const [way, setWay] = useState('keep');
  const [typed, setTyped] = useState({});
  const [done, setDone] = useState(null);
  const result = useRef(null);
  useEffect(() => { if (done) result.current?.scrollIntoView({ block: 'nearest' }); }, [done]);
  useEffect(() => { setDone(null); setTyped({}); }, [source?.id, target?.id]);
  useEffect(() => {
    setList(null); setError(null);
    if (!both) return undefined;
    let current = true;
    api('people', { rename: JSON.parse(rename) }).then((r) => {
      if (!current) return;
      setList(r); setTicked(new Set(r.users.filter((u) => !u.there && !strong(u)).map((u) => u.id))); setWay(r.secret ? 'keep' : 'new');
    }, (e) => current && setError(e));
    return () => { current = false; };
  }, [source?.id, target?.id, rename, round]);
  const again = () => setRound((n) => n + 1);

  const open = Boolean(list?.users.some((u) => !u.there)); // Somebody can still be copied.
  const users = list?.users.filter((u) => ticked.has(u.id)) ?? [];
  const asking = way === 'new' ? users.filter((u) => !u.outside) : [];
  const missing = asking.filter((u) => !typed[u.id]);
  const brings = [...new Set(users.flatMap((u) => u.brings))];
  const differs = list?.roles.filter((r) => r.differs) ?? [];
  return (
    <Screen>
      <Intro title={<>Users <span className="text-to">and roles</span></>} art="people">Copy the logins your apps and team use to the new server. Nobody who's already there is changed.</Intro>
      <Panes cols={!both ? '1fr 1fr' : open ? '1fr 2fr 1.1fr' : '1fr 2.1fr'}>
      {!both ? <><ServerCard n="01" side="source" /><ServerCard n="02" side="target" /></> : <Section n="01" title="Servers" meta={<Act size="sm" variant="ghost" className="-mr-4" aria-label="Swap sides" busy="Swapping…" onError={showError} onAct={async () => { const r = await api('swap', {}); forgetSource(); set({ ...r, live: false, message: 'Sides swapped' }); }}><ArrowLeftRight aria-hidden="true" />Swap</Act>}>
        <Server side="source" info={source} /><Server side="target" info={target} />
      </Section>}
      {both && <Section n="02" title="Users" meta={list && `${num(users.length)} of ${num(list.users.length)} ticked`}>
        {done && <div ref={result} className="grid gap-5"><Note kind="good" title={`${plural(done.users.length, 'user')} copied`} detail={`${done.users.join(', ')}.${done.roles.length ? ` ${done.roles.length === 1 ? 'This role came' : 'These roles came'} along: ${done.roles.join(', ')}.` : ''}`} />
          <div className="grid gap-3"><h3 className="font-semibold">What to do next</h3><Todo items={['Try logging in to the new server with one of these users.', 'Put the new server\'s address in your app\'s settings and restart it.', 'If the new server lets people in without a login, turn on access control in its settings.']} /></div></div>}
        {!list && !error && <Waiting kind="connect">Looking up the users on both servers…</Waiting>}
        <ErrorNote error={error}><Button size="sm" variant="outline" onClick={again}>Try again</Button></ErrorNote>
        {list?.renamed.length > 0 && <Note title="Some databases have a new name" detail={`${list.renamed.map(([a, b]) => `${a} becomes ${b}`).join(', ')}. Logins and roles follow along.`} />}
        {list && (list.users.length ? <>
          {list.users.some((u) => !u.there && strong(u)) && <p className="max-w-[90ch] text-muted-foreground">Users marked "Powerful" can do almost anything on a server, so they aren't ticked to start with.</p>}
          <People list={list} ticked={ticked} onTicked={setTicked} />
          {brings.length > 0 && <Note title={`${plural(brings.length, 'custom role')} will be copied too`} detail={`${brings.join(', ')}. The users you ticked need ${brings.length === 1 ? 'it' : 'them'}.`} />}
          {differs.length > 0 && <Note kind="warn" title={`${plural(differs.length, 'role')} on the target allow${differs.length === 1 ? 's' : ''} something else`} detail={`${differs.map((r) => r.id).join(', ')}. The target's version stays as it is, so users with that role may be able to do more or less than before.`} />}
        </> : <Note title="The source has no users" detail="It lets everyone in without a login, so there's nothing to copy." fix="If the new server asks for a login, add a user for your app there." />)}
      </Section>}
      {both && open && <Section n="03" title="Passwords">
        <Choices label="Which password should they use?" value={way} onChange={setWay} options={[
          { value: 'keep', title: 'The one they have now', disabled: !list.secret, text: list.secret ? 'Your apps log in as before. It\'s copied in scrambled form, so nobody sees it.' : 'Not available: your login on the source isn\'t allowed to read them. A user with the root or backup role is.' },
          { value: 'new', title: 'A new one', text: 'You set one for each user, then change it in your apps.' }]} />
        {!users.length && way === 'new' && <p className="text-muted-foreground">Tick a user to set a password for.</p>}
        {asking.length > 0 && <Passwords users={asking} typed={typed} onTyped={setTyped} />}
      </Section>}
      </Panes>
      {list?.users.length > 0 && <Bar>
        <Act disabled={!users.length || missing.length > 0} busy="Copying…" onError={(e) => { showError(e); again(); }} onAct={async () => {
          const r = await api('people/copy', { users: users.map((u) => u.id), rename: JSON.parse(rename), passwords: Object.fromEntries(asking.map((u) => [u.id, typed[u.id]])) });
          setDone(r); setTyped({}); again(); tell(`${plural(r.users.length, 'user')} copied to ${get().target?.label}`);
          document.getElementById('main')?.focus({ preventScroll: true });
        }}>{users.length ? `Copy ${plural(users.length, 'user')}` : 'Copy users'}</Act>
        <Button variant="outline" onClick={again}>Look again</Button>
        {!users.length ? <span className="text-sm text-muted-foreground">{list.users.every((u) => u.there) ? 'Everyone is on the target already' : 'Tick at least one user first'}</span> : missing.length > 0 && <span className="text-sm text-muted-foreground">Fill in every password first</span>}
      </Bar>}
    </Screen>
  );
}
