// The Windows app: a window around the page, an icon next to the clock, and the server behind both.
// This part and MongoMan.exe aren't replaced by updates. When it changes in a way the server relies on,
// raise SHELL here and "desktop" in the main package.json together. When the server can also do without it,
// raise only SHELL, so nobody has to download everything again. The server is told which one it runs in.
import { app, BrowserWindow, dialog, Menu, Notification, screen, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { supervise } from '../src/update/supervise.js';

const SHELL = 4; // 2 shows notifications itself, also when the window was never opened. 3 has a menu for text boxes. 4 gives the server a key.
/** The folder somebody unzipped, or this project while it's being worked on. */
const HOME = app.isPackaged ? path.dirname(process.execPath) : process.env.MONGOMAN_HOME ?? path.join(import.meta.dirname, '..');
const ROOT = app.isPackaged ? path.join(HOME, 'app') : path.join(import.meta.dirname, '..');
const DATA = path.join(HOME, 'data');
const LOG = path.join(DATA, 'mongoman.log');
const ICON = path.join(import.meta.dirname, 'icon.ico');
const BACKGROUND = '--background';
const KEY = process.env.MONGOMAN_KEY ?? randomBytes(32).toString('hex'); // Every request to the server needs it, so other programs can't give it orders.

let win = null;
let tray = null;
let child = null;
let url = null;
let loaded = false; // Whether the window shows the page, and not nothing or an error.
let up = false; // Whether the server answers.
let updating = false;
let leaving = false;
let asking = false;
let wanted = !process.argv.includes(BACKGROUND); // Whether the window opens once it's there.
let again = false; // Somebody opened MongoMan while it was closing.
let wake = []; // Waiting for an update to be over, one way or the other.
let lines = null;
const shown = new Set(); // Notifications on screen. Without this they'd be forgotten, and clicking one would do nothing.

// ---------- small things to remember ----------
const NOTES = path.join(DATA, 'window.json');
let notes = {};
function note(patch) { notes = { ...notes, ...patch }; try { fs.writeFileSync(NOTES, JSON.stringify(notes)); } catch { /* Only the size of the window is lost. */ } }

/** Data stays next to MongoMan.exe, so that has to be a place where this person may save files. */
function prepare() {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    const probe = path.join(DATA, `.probe-${process.pid}`);
    fs.writeFileSync(probe, ''); fs.rmSync(probe);
  } catch {
    dialog.showErrorBox('MongoMan can\'t save anything here', `It keeps your connections and backups in its own folder, and Windows doesn't allow saving in:\n\n${HOME}\n\nMove the whole MongoMan folder somewhere else, such as Documents, and open it again.`);
    return false;
  }
  app.setPath('userData', path.join(DATA, 'window'));
  return true;
}

const free = (port) => new Promise((done) => { const s = net.createServer().once('error', () => done(false)).listen({ port, host: '127.0.0.1', exclusive: true }, () => s.close(() => done(true))); });
/** Colours and text size belong to the address of the page, so the same port is used every time if possible. */
async function choosePort() {
  const first = Number(process.env.PORT) || notes.port || 4321;
  for (let port = first; port < first + 50; port++) if (await free(port)) { if (!notes.port && !process.env.PORT) note({ port }); return port; }
  throw new Error(`Ports ${first} to ${first + 49} are all in use.`);
}

const write = (text) => { try { fs.writeSync(lines, `\n  ${text}\n\n`); } catch { /* The app matters more than its log. */ } };

// ---------- the server ----------
function start(port, env) {
  const { MONGOMAN_DATA, NO_OPEN, ...rest } = process.env;
  child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT, windowsHide: true, stdio: ['ignore', lines, lines, 'ipc'],
    env: { ...rest, ...env, NO_OPEN: '1', PORT: String(port), ELECTRON_RUN_AS_NODE: '1', MONGOMAN_HOME: HOME, MONGOMAN_DESKTOP: String(SHELL), MONGOMAN_KEY: KEY },
  });
  child.once('exit', () => { up = false; });
  // The server asks for the shortcut that starts MongoMan at sign-in, because only this process can make one.
  child.on('message', (m) => {
    if (m?.notice) return announce(m.notice);
    if (!m?.shortcut) return;
    const made = shell.writeShortcutLink(m.shortcut, { target: process.execPath, args: BACKGROUND, cwd: HOME, icon: process.execPath, iconIndex: 0, description: 'Starts MongoMan without a window' });
    child.send({ shortcut: made });
  });
  return child;
}
/** Somebody who's looking at the window already sees it there. */
function announce({ title, text }) {
  if (!Notification.isSupported() || (win?.isVisible() && win.isFocused())) return;
  const notice = new Notification({ title: String(title), body: String(text), icon: ICON });
  const gone = () => shown.delete(notice);
  notice.on('click', () => { gone(); open(); }).on('close', gone).on('failed', gone);
  shown.add(notice);
  notice.show();
}
/** The setting for closing the window, and what's running now. */
async function status() {
  if (up) try {
    const res = await fetch(`${url}/api/desktop`, { headers: { 'x-mongoman': KEY }, signal: AbortSignal.timeout(3000) });
    if (res.ok) return await res.json();
  } catch { /* It may be too busy to answer, so that counts as running. */ }
  let tray = true;
  try { tray = JSON.parse(fs.readFileSync(path.join(DATA, 'desktop.json'), 'utf8')).tray !== false; } catch { /* Nobody changed it. */ }
  return { tray, busy: up ? 'unknown' : null };
}
const settled = () => { updating = false; for (const go of wake) go(); wake = []; };

async function serve(port) {
  for (;;) {
    const { code } = await supervise({
      root: ROOT, say: write, start: (env) => start(port, env),
      onUpdate: () => { updating = true; },
      onReady: () => {
        up = true;
        settled();
        if (leaving) { if (child.connected) child.disconnect(); } // Somebody quit while this version was starting.
        else if (win.isVisible() && !loaded) load();
      },
    });
    settled();
    if (leaving || code === 0) return;
    // It stopped by itself, so nobody should be left with a window that does nothing.
    let choice;
    while ((choice = await tell({ type: 'error', message: 'MongoMan stopped working', detail: 'Your saved connections and the progress of a move are kept. The log says what happened.', buttons: ['Start again', 'Show log', 'Close MongoMan'], defaultId: 0, cancelId: 2 })) === 1) await shell.openPath(LOG);
    if (choice === 2) return;
    loaded = false;
  }
}

// ---------- the window ----------
async function tell(options) {
  const all = { title: 'MongoMan', noLink: true, ...options };
  return (await (win?.isVisible() ? dialog.showMessageBox(win, all) : dialog.showMessageBox(all))).response;
}
function load() { loaded = true; win.loadURL(url).catch(() => { loaded = false; }); }
function open() {
  if (leaving) return;
  if (!win) { wanted = true; return; }
  if (up && !loaded) load();
  if (win.isMinimized()) win.restore();
  if (notes.maximized && !win.isVisible()) win.maximize();
  win.show();
  win.focus();
}
/** The page's top bar is the top of the window, so Windows draws its three buttons there in the same colours. */
const BAR = 48;
const bar = (color) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)); return { color, symbolColor: r * 0.3 + g * 0.6 + b * 0.1 > 128 ? '#12151b' : '#f1f2f4', height: BAR }; };
const ours = (address) => { try { return new URL(address).origin === url; } catch { return false; } };
/** Links to other places open in the normal browser. */
const outside = (address) => { try { if (new URL(address).protocol === 'https:') shell.openExternal(address); } catch { /* Not a link. */ } };

function makeWindow() {
  const { bounds } = notes;
  const area = bounds && screen.getDisplayMatching(bounds).workArea;
  const seen = area && bounds.x < area.x + area.width - 100 && bounds.x + bounds.width > area.x + 100 && bounds.y >= area.y - 10 && bounds.y < area.y + area.height - 50;
  const color = /^#[0-9a-f]{6}$/i.test(notes.color) ? notes.color : '#12151b';
  win = new BrowserWindow({
    width: 1360, height: 860, ...(seen ? bounds : {}), minWidth: 720, minHeight: 520, show: false, title: 'MongoMan', icon: ICON, backgroundColor: color, titleBarStyle: 'hidden', titleBarOverlay: bar(color),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  const page = win.webContents;
  const allowed = (permission) => ['notifications', 'clipboard-sanitized-write'].includes(permission);
  page.session.setPermissionRequestHandler((_, permission, answer, about) => answer(allowed(permission) && ours(about.requestingUrl)));
  page.session.setPermissionCheckHandler((_, permission, origin) => allowed(permission) && ours(origin));
  page.session.webRequest.onBeforeSendHeaders({ urls: [`${url}/api/*`] }, ({ requestHeaders }, answer) => answer({ requestHeaders: { ...requestHeaders, 'x-mongoman': KEY } }));
  page.setWindowOpenHandler((about) => { if (ours(about.url)) open(); else outside(about.url); return { action: 'deny' }; }); // The page asks for itself when its notification is clicked.
  for (const event of ['will-navigate', 'will-redirect']) page.on(event, (e) => { if (!ours(e.url)) { e.preventDefault(); outside(e.url); } });
  page.on('did-change-theme-color', (_, next) => { if (!/^#[0-9a-f]{6}/i.test(next ?? '')) return; const now = next.slice(0, 7); win.setTitleBarOverlay(bar(now)); win.setBackgroundColor(now); if (now !== notes.color) note({ color: now }); });
  page.on('render-process-gone', (_, { reason }) => { if (!leaving && reason !== 'clean-exit') { loaded = false; if (up && win.isVisible()) load(); } });
  // The page has its own menu for everything else. This one is here because the page may not read the clipboard, so it couldn't paste.
  page.on('context-menu', (_, { isEditable, selectionText, editFlags: can }) => {
    const items = isEditable ? [['Undo', 'undo', can.canUndo], null, ['Cut', 'cut', can.canCut], ['Copy', 'copy', can.canCopy], ['Paste', 'paste', can.canPaste], null, ['Select all', 'selectAll', can.canSelectAll]] : selectionText.trim() ? [['Copy', 'copy', can.canCopy]] : [];
    if (items.length) Menu.buildFromTemplate(items.map((x) => (x ? { label: x[0], role: x[1], enabled: x[2] } : { type: 'separator' }))).popup({ window: win });
  });
  win.on('close', (e) => { remember(); if (!leaving) { e.preventDefault(); close(); } });
  // Windows is really shutting down. It doesn't wait for long, and must not be held up.
  win.on('session-end', () => { leaving = true; if (child?.connected) child.disconnect(); });
}
function remember() { if (win.isVisible() && !win.isMinimized()) note({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }); }

// ---------- closing ----------
function hide() {
  remember();
  win.hide();
  if (notes.told) return;
  note({ told: true });
  tray.displayBalloon({ title: 'MongoMan is still running', content: 'Click this icon to open it again. You can change this under Settings.', icon: ICON, iconType: 'custom' });
}
const WHAT = { 'a move': 'Its progress is saved if you stop it now, and you can resume it from Past moves.', 'a change to many documents': 'If you stop it now, documents that are already changed stay changed.', 'deleting many documents': 'If you stop it now, documents that are already deleted stay deleted.' };
const about = (work) => (work === 'unknown' ? { type: 'question', message: 'MongoMan isn\'t answering right now', detail: 'It may still be working. If you stop it now, that work may have to be started again.' } : { type: 'question', message: `${work[0].toUpperCase()}${work.slice(1)} is still running`, detail: WHAT[work] ?? 'If you stop it now, it has to be started again.' });

/** The window's own close button. */
async function close() {
  if (asking || leaving) return;
  asking = true;
  try {
    const now = await status();
    if (updating || now.tray) return hide();
    if (now.busy) {
      const choice = await tell({ ...about(now.busy), buttons: ['Keep running', 'Stop and quit', 'Cancel'], defaultId: 0, cancelId: 2 });
      if (choice === 0) return hide();
      if (choice === 2) return;
    }
    quit();
  } finally { asking = false; }
}
/** Quit in the menu next to the clock. */
async function askQuit() {
  if (asking || leaving) return;
  asking = true;
  try {
    const now = await status();
    if (now.busy && await tell({ ...about(now.busy), buttons: ['Stop and quit', 'Cancel'], defaultId: 1, cancelId: 1 }) === 1) return;
    quit();
  } finally { asking = false; }
}
async function quit() {
  if (leaving) return;
  leaving = true;
  win?.hide();
  // Stopping halfway through an update would look like the new version doesn't work.
  if (updating) await new Promise((go) => { wake.push(go); });
  if (child?.connected) child.disconnect(); // The server saves its progress and closes.
  setTimeout(() => child?.kill(), 60_000).unref();
}

// ---------- start ----------
function menus() {
  // Never shown. It's what makes the usual keys for zooming and full screen work.
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CommandOrControl+=' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] }]));
  tray = new Tray(ICON);
  tray.setToolTip('MongoMan');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open MongoMan', click: open }, { label: 'Show log', click: () => shell.openPath(LOG) }, { type: 'separator' }, { label: 'Quit', click: askQuit }]));
  tray.on('click', open);
  tray.on('balloon-click', open);
}

async function main() {
  if (!prepare()) return app.exit(1);
  // Only one per folder. Opening it again shows the window that's already there.
  if (!app.requestSingleInstanceLock()) return app.exit(0);
  app.on('second-instance', (_, args) => { if (args.includes(BACKGROUND)) return; if (leaving) again = true; else open(); });
  app.on('before-quit', (e) => { if (!leaving) { e.preventDefault(); quit(); } });
  app.on('window-all-closed', () => {});
  app.setAppUserModelId('MongoMan'); // Windows shows this as the name on notifications.
  await app.whenReady();
  try { notes = JSON.parse(fs.readFileSync(NOTES, 'utf8')) ?? {}; } catch { /* The first time. */ }
  try {
    lines = fs.openSync(LOG, fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6 ? 'w' : 'a', 0o600);
    const port = await choosePort();
    url = `http://127.0.0.1:${port}`;
    menus();
    makeWindow();
    if (wanted) open();
    await serve(port);
  } catch (err) {
    dialog.showErrorBox('MongoMan couldn\'t start', err.message);
    return app.exit(1);
  }
  leaving = true;
  tray?.destroy();
  if (again) app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== BACKGROUND) });
  return app.exit(0);
}
main();
