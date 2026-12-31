import { useSyncExternalStore } from 'react';
import { chime, current } from './settings.js';
import { verifyPercent } from '@/components/tasks/progress-tree';

/** The server only listens to who has its key. All tabs share it, and the Windows app adds its own to every request. */
const KEY = 'mongoman-key';
let given = '1';
const key = () => { try { return localStorage.getItem(KEY) ?? given; } catch { return given; } };
async function call(path, body, signal) {
  const res = await fetch(`/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-mongoman': key(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body), signal,
  }).catch(() => { throw signal?.aborted ? { stopped: true } : { title: 'MongoMan isn\'t running any more', detail: state.desktop ? 'It may have been closed.' : 'Its window may have been closed.', fix: state.desktop ? 'Open MongoMan again. Your progress is saved.' : 'Start it again, then reload this page. Your progress is saved.' }; });
  if (res.status === 401) set({ locked: true });
  return res;
}
/** With a `signal`, the question can be taken back. It then fails with `stopped`. */
export async function api(path, body, signal) {
  const res = await call(path, body, signal);
  const data = await res.json().catch((err) => { throw signal?.aborted ? { stopped: true } : err; });
  if (!res.ok) throw data;
  return data;
}
/** Saves an answer as a file. */
export async function download(path, name) {
  const res = await call(path);
  if (!res.ok) throw { title: 'The file couldn\'t be made' };
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** MongoMan opens the page with a ticket, which gets the key once. */
async function enter() {
  const [, ticket] = window.location.hash.match(/^#\/ticket\/(\w+)$/) ?? [];
  if (!ticket) return;
  window.history.replaceState(null, '', '/');
  try {
    given = (await api('key', { ticket })).key;
    localStorage.setItem(KEY, given);
  } catch { /* It was used before, or storage is off. The next request shows whether this page may go on. */ }
  set({ locked: false });
}

const FRESH = { items: null, selected: new Set(), rename: {}, live: false, clash: 'skip', speed: 0, verifyAfter: 'full' };
let state = {
  loaded: false, closed: false, locked: false, desktop: null, notifies: false, update: null, updateOpen: false, newsOpen: false, route: 'home', from: null, step: 'connect', source: null, target: null, job: null, task: null, unlocked: {}, folders: {}, saved: [], restoreFile: '', importTo: null, resumeId: null, rate: 0, message: '', dialog: null, toast: null, side: {}, ...FRESH,
};
const listeners = new Set();
export const get = () => state;
export function set(patch) { state = { ...state, ...patch }; listeners.forEach((f) => f()); }
export const useApp = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, get);

export const loadSaved = () => api('connections').then((saved) => set({ saved }), () => {});

/** Only the Windows app has this: whether closing its window leaves MongoMan running. */
const loadDesktop = () => api('desktop').then((desktop) => set({ desktop }), () => {});
/** Where a link to another website goes, for people who can't see that happen. */
export const opens = () => (state.desktop ? 'opens in your browser' : 'opens in a new tab');

// ---------- moving around ----------
const ROUTES = ['home', 'connections', 'explore', 'health', 'move', 'compare', 'people', 'backup', 'restore', 'import', 'export', 'history', 'help', 'settings'];
/** What a page was called before, for old links. */
const OLD_ROUTES = { accessibility: 'settings' };
let leaving = null; // The page a button was pressed on, until the next one is open.
/** Opens another page from a button on this one, which then has a link back. The menu's own links don't leave one. */
export const go = (route) => { if (route === state.route) return; leaving = state.route; window.location.hash = `/${route}`; };
/** Goes to the page you came from, without a link back again. */
export const goBack = () => { window.location.hash = `/${state.from}`; };
/** Shows what's on one of the two connected servers. */
export const explore = (side) => { set({ side: { ...state.side, explore: side } }); go('explore'); };
const focusMain = () => { document.getElementById('main')?.focus({ preventScroll: true }); window.scrollTo(0, 0); };
export function goStep(step) { set({ step }); requestAnimationFrame(focusMain); if (state.route !== 'move') go('move'); }
function readRoute(first) {
  const name = window.location.hash.replace(/^#\/?/, '');
  const route = OLD_ROUTES[name] ?? name;
  set({ route: ROUTES.includes(route) ? route : 'home', from: leaving });
  leaving = null;
  if (first !== true) requestAnimationFrame(focusMain);
}

// ---------- dialogs ----------
export const showError = (e) => set({ dialog: { title: e.title ?? 'Something went wrong', text: e.detail ?? e.message ?? '', fix: e.fix } });
export const ask = (title, text, yes, onYes, danger = false, fix) => set({ dialog: { title, text, yes, onYes, danger, fix } });
export const say = (message) => set({ message });
let hide;
export const closeToast = () => { clearTimeout(hide); set({ toast: null }); };
/** Says it, and shows it on screen for a moment. Bad news stays until it's closed, because nobody may be looking when it comes. */
export const tell = (message, bad = false) => { closeToast(); set({ message, toast: { message, bad } }); if (!bad) hide = setTimeout(closeToast, 5000); };

// ---------- progress ----------
export const ACTIVE = ['copying', 'indexing', 'syncing', 'finishing', 'pausing'];
export const TITLES = { copying: 'Copying your data', indexing: 'Building indexes', syncing: 'In sync, ready when you are', finishing: 'Copying the last changes', pausing: 'Pausing…', paused: 'Paused', failed: 'The copy stopped', copied: 'Everything is copied' };
export function jobProgress(job) {
  const data = job.items.filter((i) => i.type !== 'view');
  const known = data.every((i) => i.total != null);
  const total = data.reduce((n, i) => n + Math.max(i.total ?? 0, i.copied), 0);
  const copied = data.reduce((n, i) => n + i.copied, 0);
  const share = ['copied', 'indexing', 'syncing', 'finishing'].includes(job.status) ? 1 : total ? copied / total : 0;
  return { total, copied, known, percent: Math.min(100, Math.floor(share * 100)) };
}
export const TASK = {
  backup: { running: 'Backing up', done: 'Your backup is ready', failed: 'The backup didn\'t finish', cancelled: 'Backup cancelled' },
  check: { running: 'Checking a backup', done: 'This backup is whole', failed: 'This backup can\'t be trusted', cancelled: 'Check cancelled' },
  unlock: { running: 'Unlocking a backup', done: 'The unlocked copy is ready', failed: 'The backup wasn\'t unlocked', cancelled: 'Unlocking cancelled' },
  restore: { running: 'Restoring', done: 'Your data is back', failed: 'The restore didn\'t finish', cancelled: 'Restore cancelled' },
  compare: { running: 'Comparing', done: 'The comparison is finished', failed: 'The comparison didn\'t finish', cancelled: 'Comparison cancelled' },
  export: { running: 'Exporting', done: 'Your files are ready', failed: 'Some collections weren\'t exported', cancelled: 'Export cancelled' },
  edit: { running: 'Changing many documents', done: 'Your documents are changed', failed: 'The change stopped', cancelled: 'Change stopped' },
  delete: { running: 'Deleting many documents', done: 'The documents are deleted', failed: 'Deleting stopped', cancelled: 'Deleting stopped' },
  import: { running: 'Importing', done: 'Your documents are in', failed: 'The import didn\'t finish', cancelled: 'Import cancelled' },
};
export function taskProgress(task) {
  // An import reads the whole file before it saves anything, so that's the first part of the bar.
  if (task.kind === 'import') {
    const [i] = task.items;
    const through = i.done + task.report.same + task.report.refused;
    return { done: i.done, total: i.total ?? 0, percent: task.status === 'done' ? 100 : i.total == null ? Math.floor(i.read * 0.4) : Math.min(99, 40 + Math.floor((through / i.total) * 60)) };
  }
  // The backup before a change is the first part of the bar.
  if (['edit', 'delete'].includes(task.kind)) {
    const [i] = task.items;
    const first = task.saved || task.file ? 40 : 0;
    const share = (done, total) => (total ? Math.min(1, done / total) : 0);
    return { done: i.done, total: i.total, percent: task.status === 'done' ? 100 : Math.min(99, Math.floor(task.saved ? 40 * share(task.saved.done, task.saved.total) : first + (100 - first) * share(i.done, i.total))) };
  }
  if (task.kind === 'compare') return { done: 0, total: 0, percent: task.status === 'done' ? 100 : verifyPercent({ items: task.rows, mode: task.mode }) };
  const read = task.items.reduce((n, i) => n + i.done, 0);
  // Nobody knows how many documents there are, but how much of the file has been read says enough.
  if (['check', 'unlock'].includes(task.kind)) return { done: read, total: 0, percent: task.status === 'done' ? 100 : task.read };
  const known = task.items.length > 0 && task.items.every((i) => i.total != null || i.type === 'view');
  const total = task.items.reduce((n, i) => n + Math.max(i.total ?? 0, i.done), 0);
  const done = task.items.reduce((n, i) => n + i.done, 0);
  return { done, total, known, percent: task.status === 'done' ? 100 : known && total ? Math.min(99, Math.floor((done / total) * 100)) : null };
}

// ---------- keeping up to date ----------
let polling = false;
let lost = false;
let samples = [];
let spoken = 0;
let heard = null; // The news that was already there when the page opened, or was shown since.
function notify(title, body) {
  if (window.Notification?.permission !== 'granted' || !document.hidden) return;
  // The Windows app opens its hidden window when the page asks for itself.
  new Notification(title, { body }).onclick = () => (state.desktop ? window.open('/') : window.focus());
}
function finishedNews(title, good) {
  say(title);
  chime(good);
  notify('MongoMan', title);
}
/** What happened without anybody pressing a button, such as an automatic backup that didn't work. */
function hearNotices({ native, list }) {
  for (const n of heard ? list.filter((x) => !heard.has(x.id)) : []) {
    tell(n.text ? `${n.title}. ${n.text}` : n.title, n.bad);
    chime(!n.bad);
    if (!native) notify(n.title, n.text);
  }
  heard = new Set(list.map((n) => n.id));
}
function speakProgress(name, percent) {
  const every = Number(current().announce);
  if (!every || percent == null) return;
  const mark = Math.floor(percent / every) * every;
  if (mark < spoken) spoken = 0;
  if (mark > spoken && mark < 100) { spoken = mark; say(`${name}, ${mark} percent`); }
}
export async function poll() {
  if (polling) return;
  polling = true;
  try {
    const next = await api('state');
    lost = false;
    const { job: oldJob, task: oldTask } = state;
    const { job, task } = next;
    let rate = 0;
    if (job?.status === 'copying') {
      samples.push([Date.now(), jobProgress(job).copied]);
      if (samples.length > 15) samples.shift();
      const [a, b] = [samples[0], samples.at(-1)];
      rate = b[0] > a[0] ? Math.max(0, ((b[1] - a[1]) / (b[0] - a[0])) * 1000) : 0;
      speakProgress('Copying', jobProgress(job).percent);
    } else samples = [];
    if (job?.verify?.status === 'running') speakProgress('Comparing', verifyPercent(job.verify));
    set({ source: next.source, target: next.target, job, task, unlocked: next.unlocked, folders: next.folders, canCopy: next.canCopy, notifies: next.notices.native, rate });
    hearNotices(next.notices);
    if (job && oldJob?.id === job.id && oldJob.status !== job.status) {
      if (['copied', 'failed', 'syncing'].includes(job.status)) finishedNews(TITLES[job.status], job.status !== 'failed');
      else say(TITLES[job.status]);
      if (job.status === 'copied' && job.verifyAfter && state.step === 'copy') set({ step: 'verify' });
    }
    if (oldJob?.verify?.status === 'running' && job?.verify?.status === 'done') finishedNews(job.verify.report.ok ? 'Both sides match' : 'Some things don\'t match', job.verify.report.ok);
    if (task?.status === 'running') speakProgress(TASK[task.kind].running, taskProgress(task).percent);
    if (oldTask?.status === 'running' && task && task.status !== 'running') finishedNews(TASK[task.kind][task.status], task.status === 'done');
  } catch (e) { if (!lost && !state.closed && !state.update?.work) { lost = true; showError(e); } } finally { polling = false; }
}
let updateTimer;
let gone = 0; // Since when the app hasn't answered during an update.
/** Follows an update closely while there is one, and otherwise asks now and then. A new start of the app loads the page again. */
export async function loadUpdate() {
  clearTimeout(updateTimer);
  const before = state.update;
  try {
    const next = await api('update');
    gone = 0;
    if (before && next && next.id !== before.id) { window.location.reload(); return; }
    if (next && !before?.work !== !next.work) say(next.work ? 'The update has started' : next.error?.title ?? 'The update was cancelled');
    set({ update: next, updateOpen: state.updateOpen && Boolean(next?.latest) }); // Nothing left to show, for example after a slow restart.
  } catch {
    if (before?.work) {
      gone ||= Date.now();
      if (Date.now() - gone < 120_000) set({ update: { ...before, work: { ...before.work, phase: 'restarting' } } });
      else { set({ update: null, updateOpen: false }); showError({ title: 'MongoMan didn\'t come back', detail: 'It should have started again by now.', fix: state.desktop ? 'Close MongoMan and open it again. If that doesn\'t help, right-click its icon next to the clock and choose Show log.' : 'Look at its window for a message. If it\'s closed, start MongoMan again, then reload this page.' }); }
    }
  }
  clearTimeout(updateTimer); // Another call may have been answered meanwhile.
  const { update, updateOpen } = state;
  const starting = update?.on && !update.checkedAt; // The first look at GitHub is a few seconds after the app starts.
  updateTimer = setTimeout(loadUpdate, update?.work ? (update.work.phase === 'waiting' ? 1000 : 300) : updateOpen ? 2000 : starting ? 5000 : 60_000);
}
/** Opens the window about the new version, and keeps what it says is running up to date. */
export const openUpdate = () => { set({ updateOpen: true }); loadUpdate(); };
/** Asks GitHub right away, and shows the new version if there is one. */
export async function checkUpdate() {
  const update = await api('update/check', {});
  set({ update });
  if (update.latest) openUpdate(); else tell(`You have the newest version, ${update.version}`);
}
export async function begin() {
  await enter();
  window.addEventListener('storage', (e) => { if (e.key === KEY && state.locked) window.location.reload(); }); // Another tab was let in.
  readRoute(true);
  window.addEventListener('hashchange', readRoute);
  await Promise.all([poll(), loadSaved(), loadUpdate(), loadDesktop()]);
  const { job } = state;
  set({ loaded: true, ...(job ? { step: job.status === 'copied' ? 'verify' : 'copy' } : {}) });
  setInterval(() => { if (!state.closed && !state.locked && (state.job || state.task?.status === 'running')) poll(); }, 1000);
  setInterval(() => { if (!state.closed && !state.locked) poll(); }, 15_000); // For news nobody is waiting for.
}

// ---------- actions ----------
export const forgetSource = () => set({ items: null, selected: new Set(), rename: {} });
export async function resume(id) {
  const job = await api('resume', { id });
  samples = [];
  set({ job, resumeId: null });
  goStep('copy');
}
export async function startOver() {
  try { await api('close', {}); } catch (e) { return showError(e); }
  set({ job: null, ...FRESH, selected: new Set(), rename: {} });
  return goStep('connect');
}
