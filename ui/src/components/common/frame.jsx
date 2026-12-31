import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Menu, Moon, Power, Settings, Sun, TriangleAlert, X } from 'lucide-react';
import { cn } from 'cn';
import { change, inBar, isDark, isStill, useSettings } from '@/lib/settings';
import { ACTIVE, api, ask, checkUpdate, closeToast, go, goStep, jobProgress, opens, openUpdate, set, showError, TASK, taskProgress, TITLES, useApp } from '@/lib/store';
import { AUTHOR } from '@/lib/author';
import { openAt } from '@/lib/places';
import { BADGE, MENU, PAGE } from '@/lib/pages';
import { Act, useWide } from '@/components/common/bits';
import { Index } from '@/components/common/rail';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';

/** A few pages that belong together, behind one word in the top bar. */
function MenuGroup({ group, route }) {
  const went = useRef(false);
  const here = group.pages.includes(route);
  return (
    <DropdownMenu modal={false} onOpenChange={(o) => { if (o) went.current = false; }}>
      <DropdownMenuTrigger className="group flex items-center px-2 text-muted-foreground transition-colors hover:text-foreground data-[state=open]:text-foreground">
        <span className={cn('caps flex items-center gap-1 px-1.5 py-0.5', here && 'bg-primary text-primary-foreground')}>{group.name}{here && <span className="sr-only">, you are here</span>}<ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" /></span>
      </DropdownMenuTrigger>
      {/* After choosing a page the focus belongs to that page, not to the menu. */}
      <DropdownMenuContent sideOffset={0} onCloseAutoFocus={(e) => { if (went.current) e.preventDefault(); }}>
        {group.pages.map((id) => { const { name, menu, short, Icon, color } = PAGE[id]; return (
          <DropdownMenuItem key={id} asChild onSelect={() => { went.current = true; }}><a href={`#/${id}`} aria-current={route === id ? 'page' : undefined} className="no-underline">
            <span aria-hidden="true" className={cn('tile size-9', BADGE[color])}><Icon /></span><span className="min-w-0"><span className="block font-medium">{menu ?? name}</span><span className="block text-sm text-muted-foreground">{short}</span></span>{route === id && <Check className="ml-auto" aria-hidden="true" />}
          </a></DropdownMenuItem>); })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What is running right now, for the button and the line under the top bar. */
function useRunning() {
  const app = useApp();
  const { task, job } = app;
  if (task?.status === 'running') return { name: TASK[task.kind].running, percent: taskProgress(task).percent, open: () => { if (!['edit', 'delete'].includes(task.kind)) return go({ check: 'backup', unlock: 'backup' }[task.kind] ?? task.kind); if (app[task.side]) openAt(app[task.side], task); set({ side: { ...app.side, explore: task.side } }); return go('explore'); } };
  if (job && ACTIVE.includes(job.status)) return { name: job.status === 'syncing' ? 'In sync' : TITLES[job.status].split(' ')[0], percent: job.status === 'copying' ? jobProgress(job).percent : null, open: () => goStep('copy') };
  if (job?.verify?.status === 'running') return { name: 'Comparing', percent: null, open: () => goStep('verify') };
  return null;
}

const quit = () => ask('Quit MongoMan?', 'Anything still running stops. A move can be resumed from Past moves next time. A backup, restore, import or export has to be started again. A change to many documents stops where it is.', 'Quit', async () => { set({ closed: true }); await api('quit', {}); });

export function TopNav() {
  const { route, job } = useApp();
  useSettings();
  // The links fold into a menu in a narrow window, or when the text is made much larger.
  const wide = useWide(inBar ? 84 : 74);
  const [open, setOpen] = useState(false);
  const running = useRunning();
  useEffect(() => setOpen(false), [route, wide]);
  const cell = 'grid min-w-12 place-items-center border-l text-muted-foreground transition-colors hover:bg-muted hover:text-foreground';
  const link = (id) => (
    <a key={id} href={`#/${id}`} aria-current={route === id ? 'page' : undefined} className={cn('group flex items-center text-muted-foreground transition-colors hover:text-foreground', wide ? 'px-2' : 'min-h-12 border-b px-5')}>
      <span className={cn('caps px-1.5 py-0.5', route === id && 'bg-primary text-primary-foreground')}>{PAGE[id].menu ?? PAGE[id].name}</span>
    </a>
  );
  const links = MENU.map((m) => (typeof m === 'string' ? link(m) : wide ? <MenuGroup key={m.name} group={m} route={route} />
    : <div key={m.name} role="group" aria-label={m.name} className="border-b"><p aria-hidden="true" className="px-6.5 pt-4 pb-1 text-sm text-muted-foreground">{m.name}</p>{m.pages.map(link)}</div>));
  const main = (
    <button type="button" onClick={running?.open ?? (() => go('move'))} className="caps flex items-center gap-2 bg-primary px-5 whitespace-nowrap text-primary-foreground transition-opacity hover:opacity-85">
      {running ? <>{running.name}{running.percent != null && <span className="tabular-nums">{running.percent}%</span>}</> : job ? 'Open move' : 'New move'}
    </button>
  );
  return (
    <header className="title-bar sticky top-0 z-40 border-b bg-background/95 backdrop-blur-sm">
      <div className="flex min-h-12 items-stretch">
        <a href="#/home" className="flex items-center gap-3 border-r px-5" aria-label="MongoMan, home">
          <img src="/icon.svg" alt="" className="size-7" /><span className="display text-base">MongoMan</span>
        </a>
        {wide && <nav aria-label="Main" className="flex px-2">{links}</nav>}
        <div className="ml-auto flex items-stretch">
          <a href="#/settings" aria-label="Settings" title="Settings" aria-current={route === 'settings' ? 'page' : undefined} className={cn(cell, route === 'settings' && 'text-foreground')}><Settings className="size-5" aria-hidden="true" /></a>
          <button type="button" className={cell} aria-label={isDark() ? 'Use light colours' : 'Use dark colours'} title={isDark() ? 'Use light colours' : 'Use dark colours'} onClick={() => change({ theme: isDark() ? 'light' : 'dark' })}>{isDark() ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}</button>
          {wide && <button type="button" className={cell} aria-label="Quit MongoMan" title="Quit" onClick={quit}><Power className="size-5" aria-hidden="true" /></button>}
          {!wide && <button type="button" className={cell} aria-expanded={open} aria-controls="menu" aria-label="Menu" onClick={() => setOpen(!open)}>{open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}</button>}
          {main}
        </div>
      </div>
      {running?.percent != null && <div aria-hidden="true" className="absolute inset-x-0 -bottom-0.5 h-0.5 origin-left bg-to transition-transform duration-500" style={{ transform: `scaleX(${running.percent / 100})` }} />}
      {!wide && open && <nav id="menu" aria-label="Main" className="enter grid max-h-[calc(100vh-4rem)] overflow-y-auto border-t">{links}<button type="button" onClick={quit} className="caps min-h-12 px-6.5 text-left text-muted-foreground">Quit</button></nav>}
    </header>
  );
}

const LINK = 'text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground';
/** The last line of every page. */
export function Footer() {
  const { update } = useApp();
  return (
    <footer className="flex flex-wrap items-center justify-between gap-x-8 gap-y-1 border-t px-6 py-1 min-h-(--control) text-sm text-muted-foreground">
      <p>Made by <a href={AUTHOR.github} target="_blank" rel="noreferrer" aria-label={`${AUTHOR.name} on GitHub, ${opens()}`} className={cn(LINK, 'font-medium')}>{AUTHOR.name}</a></p>
      {update && <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><button type="button" onClick={() => set({ newsOpen: true })} aria-label={`Version ${update.version}, see what's new`} className={LINK}>Version {update.version}</button>{update.latest && !update.work ? <button type="button" onClick={openUpdate} className={LINK}>Version {update.latest.version} is ready</button> : !update.work && <Act size="sm" variant="link" busy="Checking…" onAct={checkUpdate} onError={showError}>Check for updates</Act>}</div>}
      <a href={AUTHOR.project} target="_blank" rel="noreferrer" aria-label={`MongoMan on GitHub, ${opens()}`} className={cn(LINK, 'flex items-center gap-1.5')}>GitHub<ArrowUpRight className="size-4" aria-hidden="true" /></a>
    </footer>
  );
}

/** Slow pixels falling behind the page. Decoration only, and gone when movement is reduced. */
export function Flakes() {
  useSettings();
  if (isStill()) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {Array.from({ length: 30 }, (_, i) => <i key={i} className="flake" style={{ left: `${(i * 61.8 + 3) % 100}%`, width: 3 + (i % 3), height: 3 + (i % 3), background: ['var(--input)', 'var(--from)', 'var(--input)', 'var(--to)'][i % 4], opacity: 0.25 + (i % 4) * 0.1, animationDuration: `${22 + (i % 12) * 2}s`, animationDelay: `${-i * 7.3}s` }} />)}
    </div>
  );
}

/** The five steps of a move: beside the page, or above it in a narrow window. */
export function StepIndex({ steps, step, allowed, side }) {
  if (side) return <div className="min-h-0 overflow-y-auto border-l px-6 py-6"><Index label="Steps of the move" now={steps.findIndex(([id]) => id === step)} onPick={goStep} items={steps.map(([id, name], i) => ({ id, name, about: `Step ${i + 1}, ${name}`, off: !allowed[id] }))} /></div>;
  return (
    <nav aria-label="Steps of the move" className="overflow-x-auto border-b">
      <ol className="flex">
        {steps.map(([id, name], i) => {
          const on = step === id;
          return (
            <li key={id} className={cn('border-r last:border-r-0', on ? 'flex-[3]' : 'flex-1')}>
              <button type="button" disabled={!allowed[id]} aria-label={`Step ${i + 1}, ${name}`} aria-current={on ? 'step' : undefined} onClick={() => goStep(id)}
                className={cn('caps min-h-12 w-full px-3 whitespace-nowrap', on ? 'bg-primary text-primary-foreground' : 'text-muted-foreground', !allowed[id] && 'opacity-60')}>
                {i + 1} {name}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function Toast() {
  const { toast } = useApp();
  if (!toast) return null;
  const Icon = toast.bad ? TriangleAlert : Check;
  return (
    <div className={cn('enter fixed right-5 bottom-5 z-50 flex max-w-sm items-center gap-3 rounded-lg border bg-raised px-5 py-4 font-medium', toast.bad ? 'border-warn' : 'border-good')}>
      <Icon className={cn('size-5 shrink-0', toast.bad ? 'text-warn' : 'text-good')} aria-hidden="true" />
      <span aria-hidden="true" className="min-w-0 wrap-anywhere">{toast.message}</span>
      {toast.bad && <Button size="icon" variant="ghost" aria-label="Close this message" onClick={closeToast}><X aria-hidden="true" /></Button>}
    </div>
  );
}

export function MessageDialog() {
  const { dialog } = useApp();
  const [shown, setShown] = useState(dialog);
  useEffect(() => { if (dialog) setShown(dialog); }, [dialog]);
  const d = dialog ?? shown;
  const close = () => set({ dialog: null });
  return (
    <AlertDialog open={Boolean(dialog)} onOpenChange={(o) => { if (!o) close(); }}>
      <AlertDialogContent>
        <AlertDialogHeader className="place-items-start text-left"><AlertDialogTitle>{d?.title}</AlertDialogTitle><AlertDialogDescription className="break-words">{d?.text}</AlertDialogDescription></AlertDialogHeader>
        {d?.fix && <p><strong>What to do: </strong>{d.fix}</p>}
        <AlertDialogFooter>
          {d?.yes ? <><AlertDialogCancel>Go back</AlertDialogCancel><AlertDialogAction variant={d.danger ? 'destructive' : 'default'} onClick={() => { const run = d.onYes; Promise.resolve().then(run).catch((e) => set({ dialog: { title: e.title ?? 'Something went wrong', text: e.detail ?? e.message ?? '', fix: e.fix } })); }}>{d.yes}</AlertDialogAction></> : <AlertDialogAction>OK</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
