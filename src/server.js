import { spawn } from 'node:child_process';
import { APP_NAME, createApp } from './app.js';
import { Desktop } from './desktop.js';
import { Key, readKey } from './key.js';
import { AppLogin, Login } from './login.js';
import { DATA, ROOT } from './paths.js';
import { createLog } from './shared/log.js';
import { UPDATE } from './update/install.js';

const port = Number(process.env.PORT) || 4321;
const url = `http://localhost:${port}`;
const dataDir = process.env.MONGOMAN_DATA ?? DATA;
/** Which Windows app this runs in, or null when it runs in a console and the browser. */
const desktop = Number(process.env.MONGOMAN_DESKTOP) || null;
/** The first Windows app that can show notifications itself. In an older one, the page does it while it's loaded. */
const NOTIFIES = 2;
const key = new Key(process.env.MONGOMAN_KEY);
const own = { 'x-mongoman': process.env.MONGOMAN_KEY ?? '1' };
for (const name of ['ELECTRON_RUN_AS_NODE', 'MONGOMAN_KEY']) delete process.env[name]; // Only meant for this process, not for the programs it opens.

/** The address of the page, which lets the browser in once. */
const address = (ticket) => (ticket ? `${url}/#/ticket/${ticket}` : url);

function openBrowser(page) {
  if (process.env.NO_OPEN) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', page]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [page]];
  spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref();
}

const log = createLog();
const quit = async () => { log('MongoMan is closed'); await log.flush(); process.exit(0); };
// Only start.js, which is waiting behind this, can put a new version in place.
const restart = process.send && (async () => { await log.flush(); process.exit(UPDATE); });
// Tests use a pretend release on this computer.
const feed = process.env.MONGOMAN_TEST_RELEASES?.startsWith('http://127.0.0.1:') ? { feed: `${process.env.MONGOMAN_TEST_RELEASES}/latest`, files: `${process.env.MONGOMAN_TEST_RELEASES}/`, ...(process.env.MONGOMAN_TEST_PACE ? {} : { pace: { full: 0, check: 0, countdown: 0 } }) } : {};
/** Only the window's process can make a shortcut. */
const shortcut = (file) => new Promise((done, fail) => {
  process.once('message', (m) => (m.shortcut ? done() : fail(new Error('Windows couldn\'t make the shortcut.'))));
  process.send({ shortcut: file });
});
const { server, shutdown } = createApp({ dataDir, key, log, onQuit: quit, updates: { root: ROOT, restart, desktop, ...feed }, login: desktop ? new AppLogin(process.execPath, shortcut) : new Login(ROOT), desktop: desktop && new Desktop(dataDir), notify: desktop >= NOTIFIES ? (notice) => process.send({ notice }) : null });
/** Whether the page and the app behind it really answer. A new version is only kept once they do. */
async function works() {
  const [page, state] = await Promise.all([fetch(`http://127.0.0.1:${port}/`), fetch(`http://127.0.0.1:${port}/api/state`, { headers: own })]);
  return page.ok && state.ok && (await state.json()).app === APP_NAME;
}
server.on('error', async (err) => {
  if (err.code === 'EADDRINUSE') {
    const running = await fetch(`${url}/api/ticket`, { method: 'POST', headers: { 'x-mongoman': readKey(dataDir) ?? '1' } }).then((r) => r.json()).catch(() => null);
    if (running?.app === APP_NAME && !running.locked) {
      const page = address(running.ticket);
      console.log(process.env.NO_OPEN ? `MongoMan is already running at ${page}` : 'MongoMan is already running. Opening it.');
      openBrowser(page);
      return setTimeout(() => process.exit(0), 500);
    }
    if (running?.locked) console.error(`MongoMan is already running from another folder, or for somebody else on this computer. Close that one, or set PORT to a different number.`);
    else console.error(`Another program is using port ${port}. Close it, or set PORT to a different number.`);
  } else console.error(err.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  const how = desktop ? 'What the app does is listed below.' : process.env.MONGOMAN_BACKGROUND ? 'It was started when you signed in, so it has no window. What it does is listed below.' : 'Keep this window open while you use it. What the app does is listed below.';
  key.save(dataDir);
  const page = address(key.ticket());
  console.log(`\n  MongoMan is running at ${url}\n\n  ${how}\n`);
  if (page !== url && !desktop && !process.env.MONGOMAN_BACKGROUND) console.log(`  If your browser doesn't open by itself, use this link. It works once, for 5 minutes:\n  ${page}\n`);
  openBrowser(page);
  if (process.send) works().then((ok) => { if (ok) process.send('ready'); else process.exit(1); }, () => process.exit(1));
});
let stopping = false;
const stop = async () => { if (stopping) process.exit(1); stopping = true; log('Saving progress and closing'); await shutdown(); await quit(); };
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
if (process.send) process.on('disconnect', stop); // start.js was closed the hard way.
