import './index.css';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@/lib/settings';
import { begin, useApp } from '@/lib/store';
import { Flakes, Footer, MessageDialog, Toast, TopNav } from '@/components/common/frame';
import { useWide } from '@/components/common/bits';
import { Rail } from '@/components/common/rail';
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

/** Explore is a workbench and takes the whole window. A move has its own steps beside it, and past moves are one list. */
const FULL = ['explore'];
const NO_NAMES = ['explore', 'move', 'history'];

function App() {
  const { route, loaded, closed, desktop, message } = useApp();
  const [Page, title] = PAGES[route];
  const full = FULL.includes(route);
  const beside = useWide(84) && !full;
  const names = useWide(94) && !NO_NAMES.includes(route);
  useEffect(() => { document.title = route === 'home' ? title : `${title} | MongoMan`; }, [route]);
  if (closed) return <main className="title-bar grid min-h-screen place-content-center gap-4 p-8 text-center"><h1 className="display text-4xl">{desktop ? 'Closing MongoMan…' : 'MongoMan has closed'}</h1>{!desktop && <p className="text-muted-foreground">You can close this tab.</p>}</main>;
  return (
    <div className="flex min-h-screen flex-col">
      <button type="button" onClick={() => document.getElementById('main').focus()} className="caps fixed top-2 left-2 z-50 -translate-y-24 bg-primary px-5 py-3 text-primary-foreground focus:translate-y-0">Skip to the page</button>
      <TopNav />
      <Flakes />
      <div className="frame flex flex-1 flex-col" data-full={full || undefined} style={names ? { '--rail': '14rem' } : undefined}>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-clip">{loaded && <><UpdateBar /><Page key={route} /></>}</main>
        <Footer />
      </div>
      {beside && loaded && <Rail key={route} names={names} />}
      <div aria-live="polite" role="status" className="sr-only">{message}</div>
      <Toast />
      {loaded && <><NewsDialog /><UpdateDialog /></>}
      <MessageDialog />
    </div>
  );
}
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
begin();
