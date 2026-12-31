import { useEffect, useState } from 'react';
import { Bookmark, ChevronDown, Pencil, Trash2 } from 'lucide-react';
import { api, showError, tell } from '@/lib/store';
import { Act, ErrorNote, Field, Row } from '@/components/common/bits';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export const OPS = [['is', 'is'], ['not', 'is not'], ['has', 'contains'], ['starts', 'starts with'], ['more', 'is more than'], ['less', 'is less than'], ['exists', 'exists'], ['missing', 'doesn\'t exist']];
export const NO_VALUE = ['exists', 'missing'];
const when = (at) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const filled = (q) => (q.rules ?? []).filter((r) => r.field.trim());
export const isEmpty = (kind, q) => (kind === 'steps' ? !q.steps.length : q.mode === 'code' ? ![q.filter, q.sortText, q.fields].some((t) => t.trim()) : !filled(q).length && !q.sort.trim());
/** A search in words, so you can tell them apart. */
export function inWords(kind, q) {
  if (kind === 'steps') return q.steps.map((s) => `${s.op} ${s.body}`).join(', then ');
  if (q.mode === 'code') return [q.filter, q.sortText && `sorted by ${q.sortText}`, q.fields && `only ${q.fields}`].filter(Boolean).join(', ');
  const rules = filled(q).map((r) => `${r.field} ${OPS.find(([v]) => v === r.op)?.[1] ?? r.op}${NO_VALUE.includes(r.op) ? '' : ` ${r.value || '(empty)'}`}`).join(q.any === 'any' ? ' or ' : ' and ');
  const sort = q.sort && `sorted by ${q.sort}, ${q.down === 'down' ? 'high to low' : 'low to high'}`;
  return rules && sort ? `${rules}, ${sort}` : rules || `Everything, ${sort}`;
}

/** The saved and recent searches of one collection. */
export function useSearches({ side, db, name }, kind) {
  const [list, setList] = useState({ saved: [], recent: [] });
  const call = async (route, body) => { const r = await api(`searches/${route}`, { side, db, name, kind, ...body }); setList(r); };
  useEffect(() => { call('list').catch(() => {}); }, [side, db, name]);
  const mine = (l) => l.filter((s) => s.kind === kind);
  // Not being able to remember a search is no reason to interrupt it.
  return { saved: mine(list.saved), recent: mine(list.recent), call, used: (query) => call('used', { query }).catch(() => {}) };
}

function SaveDialog({ kind, query, searches, onClose }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  const same = searches.saved.find((s) => s.title.toLowerCase() === title.trim().replace(/\s+/g, ' ').toLowerCase());
  const save = async () => { setError(null); await searches.call('save', { title, query, replace: Boolean(same) }); tell('Search saved'); onClose(); };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Save this search</DialogTitle><DialogDescription className="wrap-anywhere line-clamp-4">{inWords(kind, query)}</DialogDescription></DialogHeader>
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (title.trim()) save().catch(setError); }}>
          <Field label="Name" placeholder="For example, Unpaid orders" maxLength={60} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
          {same && <p role="status">You already have a search called {same.title}. Saving replaces it.</p>}
          <ErrorNote error={error} />
          <Row className="justify-end"><Button type="button" variant="outline" onClick={onClose}>Go back</Button><Button type="submit" disabled={!title.trim()}>{same ? 'Replace it' : 'Save'}</Button></Row>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Saved({ s, kind, searches, onRun }) {
  const [title, setTitle] = useState(null);
  const [error, setError] = useState(null);
  const rename = async () => { setError(null); await searches.call('rename', { id: s.id, title }); setTitle(null); };
  return (
    <li className="grid gap-3 border-b py-3 last:border-b-0">
      {title === null ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><div className="min-w-40 flex-1"><p className="font-semibold wrap-anywhere">{s.title}</p><p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{inWords(kind, s.query)}</p></div>
        <Row className="gap-1"><Button size="sm" variant="outline" aria-label={`Run ${s.title}`} onClick={onRun}>Run</Button><Button size="icon" variant="ghost" title="Rename" aria-label={`Rename ${s.title}`} onClick={() => setTitle(s.title)}><Pencil aria-hidden="true" /></Button>
          <Act size="icon" variant="ghost" busy="" title="Delete" aria-label={`Delete ${s.title}`} onError={setError} onAct={async () => { await searches.call('remove', { id: s.id }); tell('Search deleted'); }}><Trash2 aria-hidden="true" /></Act></Row></div>
        : <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (title.trim()) rename().catch(setError); }}><Field label="Name" maxLength={60} autoFocus autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} /><Row><Button size="sm" type="submit" disabled={!title.trim()}>Save</Button><Button size="sm" type="button" variant="outline" onClick={() => { setTitle(null); setError(null); }}>Go back</Button></Row></form>}
      <ErrorNote error={error} />
    </li>
  );
}

/** Saved and recent searches behind one button, with a way to save what's typed now. */
export function SearchMenu({ kind, query, searches, onRun }) {
  const { saved, recent } = searches;
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const later = (what) => () => setTimeout(() => setOpen(what)); // Waits for the menu to close, so it can't take the focus back from the dialog.
  const item = (s, title, text) => <DropdownMenuItem key={s.id} onSelect={() => onRun(s.query)}><span className="min-w-0"><span className="line-clamp-2 wrap-anywhere">{title}</span><span className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{text}</span></span></DropdownMenuItem>;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline"><Bookmark aria-hidden="true" />Saved searches<ChevronDown aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[26rem] max-w-(--radix-dropdown-menu-content-available-width)">
          <DropdownMenuItem disabled={isEmpty(kind, query)} onSelect={later('save')}><Bookmark aria-hidden="true" />Save this search</DropdownMenuItem>
          {saved.length > 0 && <><DropdownMenuItem onSelect={later('all')}><Pencil aria-hidden="true" />Rename or delete saved ones</DropdownMenuItem>
            <DropdownMenuSeparator /><DropdownMenuGroup><DropdownMenuLabel>Saved</DropdownMenuLabel>{saved.map((s) => item(s, s.title, inWords(kind, s.query)))}</DropdownMenuGroup></>}
          {recent.length > 0 && <><DropdownMenuSeparator /><DropdownMenuGroup><DropdownMenuLabel>Recent</DropdownMenuLabel>{recent.map((s) => item(s, inWords(kind, s.query), when(s.at)))}</DropdownMenuGroup>
            <DropdownMenuSeparator /><DropdownMenuItem onSelect={() => searches.call('clear').then(() => tell('Recent searches cleared'), showError)}><Trash2 aria-hidden="true" />Clear recent searches</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
      {open === 'save' && <SaveDialog kind={kind} query={query} searches={searches} onClose={close} />}
      <Dialog open={open === 'all' && saved.length > 0} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader><DialogTitle>Saved searches</DialogTitle><DialogDescription>For this collection. To change what one looks for, run it, edit it, and save it again under the same name.</DialogDescription></DialogHeader>
          <ul>{saved.map((s) => <Saved key={s.id} s={s} kind={kind} searches={searches} onRun={() => { close(); onRun(s.query); }} />)}</ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
