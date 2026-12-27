import { Fragment, useState } from 'react';
import { ArrowRight, ChevronRight, ChevronsDownUp, ChevronsUpDown, Cloud, Ellipsis, Laptop, Pencil, Server, Trash2, Unplug } from 'lucide-react';
import { cn } from 'cn';
import { change, useSettings } from '@/lib/settings';
import { api, ask, loadSaved, poll, showError, tell, useApp } from '@/lib/store';
import { Act, Row, Segments } from '@/components/common/bits';
import { Dots, Stream } from '@/components/common/pixels';
import { MenuItems, offer } from '@/components/common/right-click';
import { CopyAddress, copyItems } from '@/components/connections/copy';
import { byGroup, connectSide, disconnect, Mark, NameDialog, OpenDialog } from '@/components/connections/saved';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const kindOf = (c) => (c.atlas ? Cloud : /^(localhost|127\.|\[::1\])/.test(c.address) ? Laptop : Server);
const where = (c) => `${c.user ? `${c.user} at ` : ''}${c.address}`;

const Status = ({ on, className }) => <span className={cn('text-sm', on ? 'text-good' : 'text-muted-foreground', className)}>{on ? 'Connected' : 'Not connected'}</span>;

/** One server on a line, with its buttons at the end. In a narrow place the address goes below the name. `quiet` only mentions the ones that are connected. */
export function ServerLine({ name, text, on, quiet, children, ...props }) {
  return (
    <li className="@container relative border-t bg-background first:border-t-0 hover:bg-raised" {...props}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 pr-2 pl-4">
        <Mark on={on} />
        <div className="grid min-w-0 flex-1 basis-40 items-center gap-x-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <p className="font-semibold break-words">{name}</p><p className="text-sm wrap-anywhere text-muted-foreground">{text}</p>
        </div>
        <Status on={on} className={quiet && !on ? 'sr-only' : '@3xl:w-32'} />
        <div className="flex items-center gap-1">{children}</div>
      </div>
    </li>
  );
}

/** What can be done with a server, apart from opening it. */
const itemsFor = (c, on) => [
  { label: 'Edit', Icon: Pencil, run: () => on.edit(c) },
  c.on && on.close && { label: 'Disconnect', Icon: Unplug, run: () => on.close(c) },
  null, { label: 'Remove', Icon: Trash2, danger: true, run: () => on.remove(c) },
].filter((item) => item !== false && item !== undefined);
const rightClick = (c, on) => offer(() => [{ label: on.word(c), Icon: ArrowRight, run: () => on.open(c) }, null, ...copyItems({ id: c.id }, c.hasPassword), null, ...itemsFor(c, on)]);
function More({ c, on, copy, className }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className={className} data-server={c.id} aria-label={`More for ${c.name}`} title="More"><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end"><MenuItems items={[...(copy ? [...copyItems({ id: c.id }, c.hasPassword), null] : []), ...itemsFor(c, on)]} /></DropdownMenuContent>
    </DropdownMenu>
  );
}

function Rows({ list, on, quiet }) {
  return (
    <ul className="border">{list.map((c) => (
      <ServerLine key={c.id} name={c.name} text={where(c)} on={c.on} quiet={quiet} onContextMenu={rightClick(c, on)}>
        <Act size="sm" variant="outline" busy="Connecting…" aria-label={on.says(c)} onAct={() => on.open(c)}>{on.word(c)}</Act>
        <CopyAddress which={{ id: c.id }} name={c.name} hasPassword={c.hasPassword} />
        <More c={c} on={on} />
        {c.busy && <Stream />}
      </ServerLine>))}</ul>
  );
}

function Tiles({ list, on }) {
  return (
    <ul className="cells" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 17rem), 1fr))' }}>{list.map((c) => {
      const Kind = kindOf(c);
      return (
        <li key={c.id} onContextMenu={rightClick(c, on)} className="group/tile relative grid grid-rows-[auto_1fr_auto] gap-5 bg-background p-4 hover:bg-raised" style={c.on ? { '--mark': 'inset 0 2px 0 var(--good)' } : undefined}>
          <div className="flex items-start justify-between"><Kind className="mt-1 size-5 text-muted-foreground" aria-hidden="true" /><More c={c} on={on} copy className="relative z-10 -mt-2 -mr-2" /></div>
          <div>
            {/* The whole tile is this button. The menu lies on top of it. */}
            <button type="button" aria-label={on.says(c)} aria-busy={c.busy} className="block text-left text-lg font-semibold break-words after:absolute after:inset-0" onClick={() => on.open(c)}>{c.name}</button>
            <p className="text-sm wrap-anywhere text-muted-foreground">{where(c)}</p>
          </div>
          <div className="flex min-h-6 items-center justify-between gap-3">{c.busy ? <span className="flex items-center gap-2 text-sm"><Dots />Connecting…</span> : <Status on={c.on} />}<ArrowRight className="size-4 text-muted-foreground transition-transform group-hover/tile:translate-x-1 group-hover/tile:text-foreground" aria-hidden="true" /></div>
          {c.busy && <Stream />}
        </li>);
    })}</ul>
  );
}

const Fact = ({ name, children }) => <div className="grid gap-x-6 border-t py-2.5 first:border-t-0 @md:grid-cols-[8rem_minmax(0,1fr)]"><dt className="text-muted-foreground">{name}</dt><dd className="wrap-anywhere">{children}</dd></div>;
const password = (c) => (!c.hasPassword ? 'Not needed' : c.remembered ? 'Remembered on this computer' : c.needsPassword ? 'Asked for when you open it' : 'Kept until you close MongoMan');

function About({ c, on }) {
  const Kind = kindOf(c);
  return (
    <section aria-label={`About ${c.name}`} onContextMenu={rightClick(c, on)} className="@container relative grid content-start gap-5 p-5">
      <div className="flex items-start gap-4"><Kind className="mt-1.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" /><div className="min-w-0"><h3 className="display text-2xl break-words">{c.name}</h3><p className="mt-1.5 flex items-center gap-2"><Mark on={c.on} /><Status on={c.on} /></p></div></div>
      <dl className="border-y">
        <Fact name="Address">{c.address}</Fact>
        <Fact name="User">{c.user || 'None'}</Fact>
        <Fact name="Password">{password(c)}</Fact>
        <Fact name="Group">{c.group || 'None'}</Fact>
      </dl>
      <Row className="gap-2">
        <Act size="sm" busy="Connecting…" aria-label={on.says(c)} onAct={() => on.open(c)}>{on.word(c)}</Act>
        <CopyAddress which={{ id: c.id }} name={c.name} hasPassword={c.hasPassword} words />
        <Button size="sm" variant="outline" aria-label={`Edit ${c.name}`} onClick={() => on.edit(c)}>Edit</Button>
        {c.on && <Act size="sm" variant="outline" aria-label={`Disconnect ${c.name}`} onError={showError} onAct={() => on.close(c)}>Disconnect</Act>}
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Remove ${c.name}`} onClick={() => on.remove(c)}>Remove</Button>
      </Row>
      {c.busy && <Stream />}
    </section>
  );
}

/** The servers on the left, and everything about the chosen one on the right. */
function Details({ items, on }) {
  const [id, setId] = useState(null);
  const chosen = items.find((c) => c.id === id) ?? items.find((c) => c.on) ?? items[0];
  return (
    <div className="@container"><div className="grid border @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="min-w-0 border-b @3xl:border-r @3xl:border-b-0">
        <Groups items={items} on={on} tight>{(list) => <ul>{list.map((c) => (
          <li key={c.id} onContextMenu={rightClick(c, on)} className="border-t first:border-t-0"><button type="button" aria-current={c.id === chosen.id || undefined} className={cn('flex min-h-(--control) w-full items-center gap-3 px-4 py-2 text-left', c.id === chosen.id ? 'bg-accent' : 'hover:bg-raised')} onClick={() => setId(c.id)}>
            <Mark on={c.on} /><span className="min-w-0 flex-1 font-medium break-words">{c.name}</span>{c.on && <span className="sr-only">Connected</span>}<ChevronRight className={cn('size-4 shrink-0 text-muted-foreground', c.id !== chosen.id && 'invisible')} aria-hidden="true" />
          </button></li>))}</ul>}</Groups>
      </div>
      {/* Stays in view next to a long list. */}
      <div className="min-w-0 self-start @3xl:sticky @3xl:top-13"><About key={chosen.id} c={chosen} on={on} /></div>
    </div></div>
  );
}

/** The servers without a group first, then each group under its name. `children` draws a list of them. */
function Groups({ items, on, tight, children }) {
  const { closed } = useSettings();
  return (
    <div className={tight ? 'grid' : 'grid gap-5'}>
      {byGroup(items).map(([name, list]) => {
        if (!name) return <Fragment key="">{children(list)}</Fragment>;
        const open = !closed.includes(name);
        const toggle = () => change({ closed: open ? [...closed, name] : closed.filter((n) => n !== name) });
        const connected = list.filter((c) => c.on).length;
        return (
          <section key={name} aria-label={name} className={cn('grid min-w-0', tight ? 'border-t first:border-t-0' : 'gap-2')}>
            <div onContextMenu={offer(() => [{ label: open ? 'Fold up' : 'Unfold', Icon: open ? ChevronsDownUp : ChevronsUpDown, run: toggle }, on.renameGroup && { label: 'Rename group', Icon: Pencil, run: () => on.renameGroup(name) }].filter(Boolean))} className={cn('flex items-center justify-between gap-2', tight && 'min-h-9 bg-raised pl-2', tight && open && 'border-b')}>
              <h3 className="min-w-0"><button type="button" aria-expanded={open} className="flex min-h-9 items-center gap-2 text-left" onClick={toggle}>
                <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden="true" /><span className="font-semibold break-words">{name}</span><span className="shrink-0 text-sm text-muted-foreground">{list.length}{!open && connected > 0 && `, ${connected} connected`}</span>
              </button></h3>
              {on.renameGroup && <Button size="icon" variant="ghost" className="size-9" aria-label={`Rename the group ${name}`} title="Rename group" onClick={() => on.renameGroup(name)}><Pencil aria-hidden="true" /></Button>}
            </div>
            {open && children(list)}
          </section>);
      })}
    </div>
  );
}

const LAYOUTS = [['rows', 'Rows'], ['tiles', 'Tiles'], ['details', 'Details']];
/** Which of the three ways the Connections page shows its servers. */
export const LayoutSwitch = () => <Segments label="Show as" value={useSettings().connections} onChange={(connections) => change({ connections })} options={LAYOUTS} />;

/** The saved connections, each one click away. `side` may be a function that picks where to connect. `slim` is without a frame or a menu, with the connected ones first.
 *  With `manage` it's the list of the Connections page, in the layout people chose. */
export function SavedList({ side, onOpen, action = 'Connect', list, manage, slim }) {
  const { saved, source, target } = useApp();
  const { connections: layout, closed } = useSettings();
  const [dialog, setDialog] = useState(null);
  const [editing, setEditing] = useState(null);
  const [group, setGroup] = useState(null);
  const [opening, setOpening] = useState([]);
  // It can also be connected without being on either side.
  const items = (list ?? saved).map((c) => {
    const live = [['source', source], ['target', target]].filter(([, info]) => info?.saved === c.id).map(([s]) => s);
    return { ...c, live, on: live.length > 0 || c.open?.length > 0, busy: opening.includes(c.id) };
  });
  const on = {
    word: (c) => (action === 'Connect' && c.on ? 'Use this one' : action),
    says: (c) => (action !== 'Connect' ? `${action} ${c.name}` : c.on ? `Use ${c.name}` : `Connect to ${c.name}`),
    open: async (c) => {
      if (c.busy) return undefined;
      if (onOpen && c.live.length) return onOpen(c.live[0]);
      const s = typeof side === 'function' ? side(c) : side;
      if (c.needsPassword) return setDialog({ entry: c, side: s });
      setOpening((ids) => [...ids, c.id]);
      try { await connectSide(s, { saved: c.id }); } catch (error) { loadSaved(); return setDialog({ entry: c, side: s, first: error }); } finally { setOpening((ids) => ids.filter((id) => id !== c.id)); }
      return onOpen?.(s);
    },
    close: manage && (async (c) => { if (c.live.length) for (const s of c.live) await disconnect(s); else { await api('connections/close', { id: c.id }); await loadSaved(); } }),
    edit: setEditing,
    remove: (c) => ask(`Remove ${c.name} from the list?`, 'The saved name, address and password are removed, and so are its searches and automatic backup schedules. The server, its data and the backups you have aren\'t touched.', 'Remove', async () => { await api('connections/remove', { id: c.id }); await loadSaved(); await poll(); tell('Connection removed'); }, true),
    renameGroup: manage && setGroup,
  };
  // The group it goes to is unfolded, or it would seem to be gone.
  const edited = async (body) => {
    const r = await api('connections/rename', { id: editing.id, ...body });
    if (body.group !== editing.group) change({ closed: closed.filter((n) => n.toLowerCase() !== body.group.trim().toLowerCase()) });
    await poll();
    tell('Connection saved');
    return r;
  };
  // One that went to another group is drawn again there, so the button that had the focus is gone. By then the dialog has given it to the page as a whole.
  const closeEdit = () => {
    const { id } = editing;
    setEditing(null);
    setTimeout(() => { if (document.activeElement?.id === 'main') document.querySelector(`[data-server="${id}"]`)?.focus(); }, 50);
  };
  const Layout = manage && layout === 'tiles' ? Tiles : Rows;
  return (
    <>
      {slim ? <div className="-mx-6"><Groups items={[...items].sort((a, b) => b.live.length - a.live.length)} on={on} tight>{(some) => <ul className="px-6">{some.map((c) => (
        <li key={c.id} onContextMenu={rightClick(c, on)} className="relative flex items-center justify-between gap-3 border-t py-2.5 first:border-t-0">
          <div className="flex min-w-0 items-start gap-3"><Mark on={c.on} className="mt-2" /><div className="min-w-0"><p className="font-semibold break-words">{c.name}</p>{c.on ? <p className="text-sm text-good">Connected</p> : <p className="text-sm wrap-anywhere text-muted-foreground">{where(c)}</p>}</div></div>
          <Act size="sm" variant="outline" busy="Connecting…" aria-label={on.says(c)} onAct={() => on.open(c)}>{on.word(c)}</Act>
          {c.busy && <Stream />}
        </li>))}</ul>}</Groups></div>
        : manage && layout === 'details' ? <Details items={items} on={on} />
          : <Groups items={items} on={on}>{(some) => <Layout list={some} on={on} quiet={!manage} />}</Groups>}
      {dialog && <OpenDialog {...dialog} onOpen={onOpen} onClose={() => setDialog(null)} />}
      {editing && <NameDialog title="Edit this connection" about="The name and the group are only used in this app." start={editing.name} group={editing.group} remember={editing.hasPassword && !editing.needsPassword ? editing.remembered : undefined} onClose={closeEdit} onSave={edited} />}
      {group && <NameDialog title="Rename this group" about="Every server in it stays in it. With the name of another group, the two become one." start={group} max={40} onClose={() => setGroup(null)} onSave={async ({ name }) => { await api('connections/group', { from: group, to: name }); tell('Group renamed'); }} />}
    </>
  );
}
