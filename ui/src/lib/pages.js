import { Archive, GitCompareArrows, ArrowRightLeft, Cable, CircleHelp, Compass, FileDown, FileUp, HeartPulse, History, House, RotateCcw, Users } from 'lucide-react';

/** Every page once, for the menu and the home screen. `short` is the line under its name in the menu, and `back` its name in a link back to it. */
export const PAGE = {
  home: { name: 'Home', Icon: House },
  connections: { name: 'Connections', Icon: Cable },
  explore: { name: 'Explore', to: 'your data', Icon: Compass, color: 'from', text: 'Search, sort and edit documents, and see what\'s in every field.' },
  health: { name: 'Health', to: 'of your servers', Icon: HeartPulse, color: 'from', text: 'Every saved server at once: memory, connections, disk space and what\'s slow, each explained.' },
  move: { name: 'Move', menu: 'Move databases', to: 'databases', Icon: ArrowRightLeft, color: 'to', short: 'From one server to another', text: 'Copy databases to another server, then compare both sides to prove everything arrived.' },
  compare: { name: 'Compare', menu: 'Compare databases', to: 'two databases', Icon: GitCompareArrows, color: 'to', short: 'See what\'s different', text: 'Find out what\'s different between two databases, down to single documents. On one server or on two.' },
  history: { name: 'Past moves', Icon: History, color: 'to', short: 'Resume one, or get its report' },
  people: { name: 'Users', menu: 'Users and roles', to: 'and roles', Icon: Users, color: 'to', short: 'Bring the logins along', text: 'Copy the logins your apps and team use, so they work on the new server too.' },
  backup: { name: 'Back up', back: 'your backups', to: 'in one click', Icon: Archive, color: 'good', short: 'Save databases to one file', text: 'Save one database, or all of them, to a single file on this computer.' },
  restore: { name: 'Restore', to: 'a backup', Icon: RotateCcw, color: 'violet', short: 'Put a backup back on a server', text: 'Put a backup back on any server. Collections that already exist are left alone.' },
  import: { name: 'Import', to: 'a file', Icon: FileUp, color: 'teal', short: 'Add an Excel, CSV or JSON file', text: 'Turn a spreadsheet or a JSON file into documents. See how they\'ll look before anything is saved.' },
  export: { name: 'Export', to: 'to files', Icon: FileDown, color: 'rose', short: 'Save collections for other programs', text: 'Save collections for a spreadsheet, a script or another program.' },
  help: { name: 'Help', Icon: CircleHelp },
};
/** The menu, in order. A page on its own, or a few that belong together. */
export const MENU = ['home', 'connections', 'explore', 'health', { name: 'Move', pages: ['move', 'compare', 'people', 'history'] }, { name: 'Backups', pages: ['backup', 'restore'] }, { name: 'Files', pages: ['import', 'export'] }, 'help'];
/** What a link back to a page says. */
export const backTo = (id) => `Back to ${PAGE[id]?.back ?? PAGE[id]?.menu ?? PAGE[id]?.name ?? 'Settings'}`;
export const BADGE = { from: 'bg-from', to: 'bg-to', good: 'bg-good', violet: 'bg-violet', rose: 'bg-rose', teal: 'bg-teal' };
