import './index.css';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@/lib/settings';
import { begin, useApp } from '@/lib/store';
import { Flakes, Footer, MessageDialog, Toast, TopNav } from '@/components/common/frame';
import { useWide } from '@/components/common/bits';
import { Crash } from '@/components/common/crash';
import { useRightClick } from '@/components/common/right-click';
import { Ruler } from '@/components/common/rail';
import { NewsDialog, UpdateBar, UpdateDialog } from '@/components/common/update';
import { Backup } from '@/pages/backup';
import { ConnectionsPage } from '@/pages/connections';
import { Explore } from '@/pages/explore';
import { Export } from '@/pages/export';
import { Health } from '@/pages/health';
import { Compare } from '@/pages/compare';
import { Help } from '@/pages/help';
import { History } from '@/pages/history';
import { Home } from '@/pages/home';
import { Import } from '@/pages/import';
import { Move } from '@/pages/move';
import { PeoplePage } from '@/pages/people';
import { Restore } from '@/pages/restore';
import { SettingsPage } from '@/pages/settings';

const PAGES = { home: [Home, 'MongoMan'], connections: [ConnectionsPage, 'Connections'], explore: [Explore, 'Explore'], health: [Health, 'Server health'], move: [Move, 'Move databases'], compare: [Compare, 'Compare databases'], people: [PeoplePage, 'Users and roles'], backup: [Backup, 'Back up'], restore: [Restore, 'Restore'], import: [Import, 'Import'], export: [Export, 'Export'], history: [History, 'Past moves'], help: [Help, 'Help'], settings: [SettingsPage, 'Settings'] };

/** Explore is a workbench and takes the whole window. */
const FULL = ['explore'];

/** Shown instead of the page when there's nothing else to do on it. */
const Only = ({ title, children }) => <main className="title-bar grid min-h-screen place-content-center gap-4 p-8 text-center"><h1 className="display text-4xl">{title}</h1>{children && <p className="mx-auto max-w-xl text-muted-foreground">{children}</p>}</main>;

function App() {
  const { route, loaded, closed, locked, desktop, message } = useApp();
  const [Page, title] = PAGES[route];
  const full = FULL.includes(route);
  const beside = useWide(84) && !full;
  const right = useRightClick();
  useEffect(() => { document.title = route === 'home' ? title : `${title} | MongoMan`; }, [route]);
  if (closed) return <Only title={desktop ? 'Closing MongoMan…' : 'MongoMan has closed'}>{!desktop && 'You can close this tab.'}</Only>;
  if (locked) return <Only title="Open MongoMan the usual way">To keep other programs out, this page only works when MongoMan opens it itself. Start MongoMan the way you always do. If it's already running, that only opens the page.</Only>;
  return (
    <div className="app" onContextMenu={right.open}>
      <button type="button" onClick={() => document.getElementById('main').focus()} className="caps fixed top-2 left-2 z-50 -translate-y-24 bg-primary px-5 py-3 text-primary-foreground focus:translate-y-0">Skip to the page</button>
      <TopNav />
      <Flakes />
      <div className="frame flex flex-1 flex-col" data-full={full || undefined}>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-clip">{loaded && <><UpdateBar /><Crash key={route}><Page /></Crash></>}</main>
        <Footer />
      </div>
      {beside && loaded && <Ruler />}
      <div aria-live="polite" role="status" className="sr-only">{message}</div>
      <Toast />
      {loaded && <><NewsDialog /><UpdateDialog /></>}
      <MessageDialog />
      {right.menu}
    </div>
  );
}
createRoot(document.getElementById('root')).render(<StrictMode><Crash><App /></Crash></StrictMode>);
begin();
