import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { backupFolder, BackupJob, CheckJob, inspectBackup, listBackups, RestoreJob, UnlockJob } from './backup/backup.js';
import { browse } from './files/browse.js';
import { examine } from './move/check.js';
import { BulkJob, preview } from './explore/bulk.js';
import { Problem, sameIdentity, scrub } from './shared/connection.js';
import { Clipboard } from './servers/clipboard.js';
import { Connections, hasPassword, shareable } from './servers/connections.js';
import * as explore from './explore/explore.js';
import { defaultFolder, ExportJob } from './files/export.js';
import { ImportJob, inspectImport } from './files/import.js';
import { openFolder, revealFile } from './files/show.js';
import { inventory, nsOf } from './shared/inventory.js';
import { ACTIVE, Job } from './move/job.js';
import { copyPeople, listPeople } from './servers/people.js';
import { PUBLIC } from './paths.js';
import { reportCsv, reportHtml, reportJson } from './move/report.js';
import { amount, count, follow } from './shared/log.js';
import { Schedules } from './backup/schedule.js';
import { Searches } from './explore/searches.js';
import { checkRules, getRules, saveRules, suggestRules } from './explore/rules.js';
import { Undo } from './explore/undo.js';
import { Store } from './move/store.js';
import { CompareJob, sideOf } from './move/compare.js';
import { Guard } from './servers/guard.js';
import { Servers } from './servers/servers.js';
import { Watch } from './servers/watch.js';
import { Key } from './key.js';
import { Notices } from './notices.js';
import { allNews } from './update/news.js';
import { SMALL, Updater } from './update/update.js';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };
export const APP_NAME = 'mongoman';

/** The kinds of longer work: what the log calls them, and what somebody would miss if the app closed now. */
const KINDS = {
  backup: { name: 'Backup', verb: 'Backed up', work: 'a backup' },
  check: { name: 'Check of a backup', verb: 'Checked', work: 'the check of a backup' },
  unlock: { name: 'Unlocking a backup', verb: 'Unlocked', work: 'unlocking a backup' },
  restore: { name: 'Restore', verb: 'Restored', work: 'a restore', writes: true },
  compare: { name: 'Comparison', verb: 'Compared', work: 'a comparison' },
  export: { name: 'Export', verb: 'Exported', work: 'an export' },
  import: { name: 'Import', verb: 'Added to', work: 'an import', writes: true },
  edit: { name: 'Change to many documents', verb: 'Changed', work: 'a change to many documents', writes: true },
  delete: { name: 'Deleting many documents', verb: 'Deleted from', work: 'deleting many documents', writes: true },
};
const capital = (text) => text[0].toUpperCase() + text.slice(1);

export function createApp({ dataDir, key = new Key(), onQuit = () => {}, log = () => {}, keeper, show = openFolder, reveal = revealFile, updates = null, login = null, desktop = null, notify = null, clipboard = new Clipboard() }) {
  const notices = new Notices(notify);
  const store = new Store(dataDir);
  const connections = new Connections(dataDir, keeper);
  const searches = new Searches(dataDir);
  const undo = new Undo();
  const links = { source: null, target: null };
  const unlocked = { source: false, target: false }; // Whether Explore may change data. Off again for every new connection.
  const servers = new Servers(connections);
  const watch = new Watch({ connections, links, servers, log });
  const guard = new Guard(dataDir, { connections, links, servers, log, notify: (n) => notices.add(n) });
  let job = null;
  let task = null;

  const busy = () => Boolean(job && (ACTIVE.has(job.state.status) || job.state.verify?.status === 'running'));
  const needIdle = () => { if (busy()) throw new Problem('A move is running', '', 'Pause it or let it finish first.'); };
  const uses = (side) => Boolean(task?.running && [task.side].flat().includes(side)); // A comparison uses two.
  const needNoExport = (side) => { if (uses(side)) throw new Problem(`This server is busy with ${KINDS[task.state.kind].work}`, '', 'Cancel it or let it finish first.'); };
  const needNoRestore = () => { if (task?.running && KINDS[task.state.kind].writes) throw new Problem(`${capital(KINDS[task.state.kind].work)} is running`, '', 'Cancel it or let it finish first.'); };
  const ready = (side) => {
    if (task?.running) throw new Problem('Something is already running', '', 'Cancel it or let it finish first.');
    if (!Object.hasOwn(links, side) || !links[side]) throw new Problem('Connect this server first');
    return links[side];
  };
  const needLinks = () => { if (!links.source || !links.target) throw new Problem('Connect both sides first'); };
  const publicInfo = (link) => {
    if (!link) return null;
    const { type, setName, hosts, version, writable, direct, atlas, label: address } = link.info;
    const name = link.saved ? connections.name(link.saved) : null;
    return { id: link.id, saved: name ? link.saved : null, label: name ?? address, address, type, setName, hosts, version, writable, direct, atlas, login: hasPassword(link.uri) };
  };
  /** The connection works either way, so a password that can't be remembered is only mentioned. */
  const keepPassword = async (id, remember) => {
    if (!id || typeof remember !== 'boolean') return null;
    try { await connections.remember(id, remember); return null; } catch (err) { log(err.message, { bad: true }); return { title: err.message, detail: err.detail, fix: err.fix }; }
  };

  /** Takes a server off one side. A saved one stays connected, so coming back to it is instant. */
  async function drop(side) {
    const link = links[side];
    links[side] = null;
    unlocked[side] = false;
    if (!link) return;
    if (!servers.holds(link)) undo.forget(link);
    await servers.release(link);
  }

  /** Disconnects a saved server, on whatever side it was used. */
  async function part(id) {
    for (const link of servers.of(id)) if (!Object.values(links).includes(link)) undo.forget(link);
    await Promise.all([servers.part(id), watch.drop(id)]);
  }

  async function chosen({ items = [], rename = {} }) {
    const want = new Set(items);
    return (await inventory(links.source.client)).filter((c) => want.has(nsOf(c)))
      .map((c) => ({ ...c, toDb: Object.hasOwn(rename, c.db) ? String(rename[c.db]).trim() : c.db }));
  }

  // Not while something is being restored or imported, because that would save half of it.
  const schedules = new Schedules(dataDir, connections, { servers, log, free: () => !task?.running, notify: (n) => notices.add(n) });

  let asked = 0; // Requests that are being answered right now, because one may be changing something.
  let leaving = false;
  /** Work that somebody would miss if the app closed now. */
  const work = () => {
    if (busy()) return 'a move';
    if (task?.running) return KINDS[task.state.kind].work;
    if (schedules.running) return 'an automatic backup';
    return null;
  };
  const working = () => work() ?? (asked ? SMALL : null);
  const updater = updates && new Updater({ ...updates, dataDir, log, working, restart: updates.restart && (async () => { leaving = true; await shutdown(); await updates.restart(); }) });
  updater?.watch();

  const shown = (link) => { const i = publicInfo(link); return i.label === i.address ? i.address : `${i.label} (${i.address})`; };

  /** Tell the console how a move is going. */
  function watchJob(from, to) {
    const { state } = job;
    const look = follow(log, () => state.items.map((i) => ({ ns: nsOf(i), phase: i.phase, done: i.copied, total: i.total, view: i.type === 'view' })), { verb: 'Copied', active: () => state.status === 'copying' });
    job.print = (message, bad = state.status === 'failed') => { look(); log(`Move: ${message}`, { bad }); };
    log(`Moving ${count(state.items.length, 'collection')} from ${from} to ${to}${state.live ? ', then keeping them in sync' : ''}`);
    return look;
  }
  /** Work goes on after its request was answered, so an error there would otherwise close the app. */
  const lost = (err) => log(`Something went wrong: ${err.message}`, { bad: true });
  function startJob(next) {
    job = next;
    const look = watchJob(shown(links.source), shown(links.target));
    job.start().done.then(look.stop).catch(lost);
    return job.view();
  }

  /** The same for the other kinds of work. `side` is null when no server is needed. */
  function startTask(next, side, about) {
    task = Object.assign(next, { side });
    const { state } = task;
    const { name, verb } = KINDS[state.kind];
    log(`${name} started: ${about}`);
    const look = follow(log, () => state.items.map((r) => ({ ...r, view: r.type === 'view' })), { verb });
    task.start().done.then(() => {
      look.stop();
      const size = state.items.reduce((n, r) => n + (r.bytes ?? 0), 0);
      if (['edit', 'delete'].includes(state.kind)) log(`${name} ${{ done: 'finished', cancelled: 'was stopped', failed: 'failed' }[state.status]}: ${state.atLeast ? 'at least ' : ''}${count(state.changed, 'document')} ${state.kind === 'edit' ? 'changed' : 'deleted'}${state.file ? `, backup saved in ${state.file}` : ''}${state.error ? `. ${state.error.title}. ${state.error.detail ?? ''}` : ''}`, { bad: state.status === 'failed' });
      else if (state.status === 'done') log(`${name} finished: ${state.kind === 'import' ? `${count(state.items[0].done, 'document')} added${state.report.same + state.report.refused ? `, ${count(state.report.same + state.report.refused, 'document')} left out` : ''}` : state.kind === 'check' ? 'everything in it is whole' : state.kind === 'compare' ? (state.report.ok ? 'both are the same' : 'there are differences') : state.kind === 'restore' ? count(state.items.filter((r) => r.phase === 'done').length, 'collection') : `${amount(state.bytes || size)}, saved in ${task.state.file ?? state.folder}`}`);
      else if (state.status === 'cancelled') log(`${name} cancelled`);
      else log(`${name} failed. ${state.error ? `${state.error.title}. ${state.error.detail ?? ''} ${state.error.fix ?? ''}` : 'Some collections couldn\'t be saved, see above.'}`, { bad: true });
    }).catch(lost);
    return task.view();
  }

  const summary = (s) => ({
    id: s.id, createdAt: s.createdAt, finishedAt: s.finishedAt, status: ACTIVE.has(s.status) && s.id !== job?.state.id ? 'paused' : s.status, live: s.live,
    source: s.source.label, target: s.target.label, collections: s.items.length, documents: s.items.reduce((n, i) => n + i.copied, 0),
    verified: s.verify?.status === 'done' ? s.verify.report.ok : null, canResume: s.status !== 'copied' && !s.error?.fatal,
  });

  const seen = (side) => {
    if (!Object.hasOwn(links, side) || !links[side]) throw new Problem('Connect this server first');
    return links[side];
  };
  const changeable = (side) => {
    const link = seen(side);
    if (!unlocked[side]) throw new Problem('Changes are turned off', 'This keeps you from changing data by accident.', 'Turn on "Allow changes" first.');
    if (busy()) throw new Problem('A move is running', 'Changing data now could make the two sides differ.', 'Pause it or let it finish first.');
    needNoExport(side);
    return link;
  };
  const looks = { find: explore.find, one: explore.findOne, count: explore.count, explain: explore.explain, aggregate: explore.aggregate, fields: explore.fields, indexes: explore.indexes, rules: getRules, 'rules/check': checkRules, 'rules/suggest': suggestRules };
  /** Searches belong to a saved connection, or to the address of one that isn't saved. */
  const searched = ({ side, db, name }) => { const link = seen(side); return { owner: link.saved && connections.name(link.saved) ? link.saved : link.info.label, db: String(db), name: String(name) }; };
  const changes = { insert: explore.insert, replace: explore.replace, remove: explore.remove, 'index/add': explore.addIndex, 'index/remove': explore.dropIndex, 'collection/add': explore.createCollection, 'collection/remove': explore.dropCollection, 'database/remove': explore.dropDatabase, undo: (link, body) => undo.back(link, body), 'rules/save': saveRules };

  const told = {
    insert: (b, r) => `Added ${count(r.added, 'document')} to`, replace: () => 'Changed a document in', remove: () => 'Deleted a document from',
    'index/add': () => 'Added an index to', 'index/remove': () => 'Deleted an index from', 'collection/add': () => 'Created', 'collection/remove': () => 'Deleted', 'database/remove': () => 'Deleted the database', undo: (b, r) => (r.was === 'edit' ? 'Undid a change in' : 'Put back a deleted document in'), 'rules/save': (b, r) => (r.text ? 'Changed the rules of' : 'Removed the rules of'),
  };

  /** A file or folder that can be shown, because it hasn't been moved or deleted. */
  const there = (place) => { if (!place || !fs.existsSync(place)) throw new Problem('That isn\'t there any more', place ?? '', 'It may have been moved, renamed or deleted.'); return place; };

  const routes = {
    ...Object.fromEntries(Object.entries(looks).map(([name, run]) => [`POST /api/explore/${name}`, (body, signal) => run(seen(body.side), body, signal)])),
    ...Object.fromEntries(Object.entries(changes).map(([name, run]) => [`POST /api/explore/${name}`, async (body) => { const link = changeable(body.side); const result = await run(link, body, (change) => undo.keep(link, body, change)); if (/^(collection|database)\/remove$/.test(name)) undo.forget(link, { db: body.db, name: body.name }); log(`${told[name](body, result)} ${body.name ? `${body.db}.${body.name}` : body.db} on ${shown(link)}`); return result; }])),
    'POST /api/explore/undoable': (body) => undo.view(seen(body.side), body),
    ...Object.fromEntries(Object.entries({
      list: () => {}, used: (where, body) => searches.used(where, body), save: (where, body) => searches.save(where, body), rename: (where, { id, title }) => searches.rename(where, id, title),
      remove: (_, { id }) => searches.remove(id), clear: (where, { kind }) => searches.clear(where, kind),
    }).map(([name, run]) => [`POST /api/searches/${name}`, (body) => { const where = searched(body); run(where, body); return searches.view(where); }])),
    'POST /api/health': () => watch.look(),
    'POST /api/health/open': async (body) => {
      const { id, direct, remember } = body;
      body.uri = await connections.open(id, body.password); // Also lets the password be removed from error messages.
      const uri = await watch.retry(id, body.uri, direct || null);
      guard.release(id);
      const stale = connections.opened(id, uri);
      return { problem: await keepPassword(id, remember ?? (stale || undefined)) };
    },
    'POST /api/health/past': ({ id }) => guard.view(String(id)),
    'POST /api/health/watch': ({ on }) => { guard.turn(on); log(on ? 'Watching saved servers, every 5 minutes' : 'Saved servers aren\'t watched any more'); return {}; },
    'POST /api/bulk/preview': (body) => preview(changeable(body.side), body),
    'POST /api/bulk/start': (body) => {
      changeable(body.side);
      const link = ready(body.side);
      if (body.confirm !== body.name) throw new Problem('Type the collection\'s name to confirm');
      return startTask(new BulkJob({ link, db: body.db, name: body.name, action: body.action, search: { rules: body.rules, any: body.any, filter: body.filter }, changes: body.changes, expect: body.expect, backup: body.backup, folder: body.folder }), body.side, `${count(body.expect, 'document')} in ${body.db}.${body.name} on ${shown(link)}`);
    },
    'POST /api/explore/unlock': ({ side, on }) => {
      const link = seen(side);
      if (on && !link.info.writable) throw new Problem('This server is read-only', 'You\'re connected to a member that only holds a copy.', 'Connect to the primary to make changes.');
      unlocked[side] = Boolean(on);
      log(`Changes turned ${on ? 'on' : 'off'} for ${shown(link)}`);
      return {};
    },
    'GET /api/state': () => ({ app: APP_NAME, source: publicInfo(links.source), target: publicInfo(links.target), job: job?.view() ?? null, unlocked, task: task ? { side: task.side, ...task.view() } : null, folders: { export: defaultFolder(), backup: backupFolder() }, canCopy: clipboard.can, notices: notices.view() }),
    'POST /api/connect': async (body) => {
      const { side, direct, saved, save } = body;
      let { remember } = body;
      if (!['source', 'target'].includes(side)) throw new Problem('Unknown side');
      needIdle(); needNoExport(side);
      // Setting body.uri also lets the password be removed from error messages.
      let link = saved && !body.password && !direct ? await servers.ready(saved, side) : null;
      if (link) body.uri = link.uri;
      else {
        if (saved) body.uri = await connections.open(saved, body.password);
        if (save) connections.check(save, body.uri);
        link = await servers.open(body.uri, { role: side, direct: direct || null, saved: saved || null });
      }
      try {
        needIdle(); needNoExport(side); // Something may have started while this was connecting.
        if (saved) { guard.release(saved); const stale = connections.opened(saved, link.uri); remember ??= stale || undefined; }
        else if (save) { link.saved = connections.add(save, link.uri); searches.adopt(link.info.label, link.saved); }
        servers.keep(link);
      } catch (err) { await servers.release(link); throw err; }
      const closed = drop(side);
      links[side] = link; // Before waiting, so nothing can come in between.
      await closed;
      log(`Connected to ${shown(link)}, MongoDB ${link.info.version}`);
      return { ...publicInfo(link), problem: await keepPassword(link.saved, remember) };
    },
    // With `stay` the server only makes room on this side, and a saved one stays connected.
    'POST /api/disconnect': async ({ side, stay }) => { needIdle(); needNoExport(side); if (Object.hasOwn(links, side) && links[side]) { const link = links[side]; if (stay && servers.holds(link)) { await drop(side); return {}; } log(`Disconnected from ${shown(link)}`); await drop(side); undo.forget(link); if (Object.values(links).some((l) => l?.saved && l.saved === link.saved)) await servers.lose(link); else if (link.saved) await part(link.saved); } return {}; },
    'GET /api/connections': () => connections.list().map((c) => ({ ...c, open: servers.of(c.id).map((l) => l.role) })),
    // One that's still connected, but not on either side.
    'POST /api/connections/close': async ({ id }) => { if (servers.of(id).length) { log(`Disconnected from ${connections.name(id)}`); await part(id); } return {}; },
    'POST /api/connections/save': async ({ side, name, group, remember }) => { const link = seen(side); link.saved = connections.add(name, link.uri, group); servers.keep(link); searches.adopt(link.info.label, link.saved); log(`Saved the connection ${shown(link)}`); return { ...publicInfo(link), problem: await keepPassword(link.saved, remember) }; },
    'POST /api/connections/rename': async ({ id, name, group, remember }) => { connections.rename(id, name, group); return { problem: await keepPassword(id, remember) }; },
    'POST /api/connections/group': ({ from, to }) => { connections.renameGroup(from, to); return {}; },
    'POST /api/connections/remove': async ({ id }) => { schedules.forget(id); searches.forget(id); connections.remove(id); guard.forget(id); await part(id); return {}; },
    // For a saved connection by its `id`, or for the server on a `side`.
    'POST /api/connections/address': ({ id, side }) => ({ address: id ? connections.shareable(id) : shareable(seen(side).uri) }),
    // The answer never has the password in it. It only goes on the clipboard.
    'POST /api/connections/copy': async (body) => {
      const { id, side } = body;
      const link = id ? null : seen(side);
      body.uri = link ? link.uri : await connections.open(id); // Also lets the password be removed from error messages.
      await clipboard.copy(body.uri);
      log(`Copied the address of ${link ? shown(link) : connections.name(id)}, with its password`);
      return { seconds: clipboard.seconds };
    },
    'POST /api/people': ({ rename }) => { needLinks(); return listPeople(links.source, links.target, rename); },
    'POST /api/people/copy': async ({ users, passwords, rename }) => {
      needLinks(); needNoRestore();
      const [from, to] = [links.source, links.target];
      const done = await copyPeople(from, to, { users, passwords, rename });
      log(`Copied ${count(done.users.length, 'user')}${done.roles.length ? ` and ${count(done.roles.length, 'role')}` : ''} from ${shown(from)} to ${shown(to)}`);
      return done;
    },
    // Each side has its own safety settings, so the first swap connects both again.
    'POST /api/swap': async () => {
      needIdle(); needNoExport('source'); needNoExport('target'); needLinks();
      const [a, b] = [links.source, links.target];
      const turned = async (link, role) => (link.saved && await servers.ready(link.saved, role)) || servers.open(link.uri, { role, saved: link.saved });
      const made = await Promise.allSettled([turned(b, 'source'), turned(a, 'target')]);
      const failed = made.find((m) => m.status === 'rejected');
      if (failed || busy() || task?.running || links.source !== a || links.target !== b) {
        await Promise.all(made.map((m) => m.value && servers.release(m.value)));
        throw failed?.reason ?? new Problem('Something changed while this was starting', '', 'Try again.');
      }
      for (const { value } of made) servers.keep(value);
      await Promise.all([drop('source'), drop('target')]);
      [links.source, links.target] = made.map((m) => m.value);
      log(`Swapped sides: now from ${shown(links.source)} to ${shown(links.target)}`);
      return { source: publicInfo(links.source), target: publicInfo(links.target) };
    },
    'POST /api/browse': ({ folder, files, near }) => browse(folder, { files: files === 'data' ? 'data' : files ? 'backup' : null, near: Boolean(near) }),
    'POST /api/inventory': async ({ side = 'source' }) => {
      if (!Object.hasOwn(links, side) || !links[side]) throw new Problem('Connect this server first');
      return (await inventory(links[side].client)).map(({ options, indexes, ...c }) => ({ ...c, indexes: indexes.length }));
    },
    'POST /api/plan': async (body) => {
      needLinks();
      const items = body.items ? await chosen(body) : await inventory(links.source.client);
      return examine({ source: links.source, target: links.target, items, live: Boolean(body.live), clash: body.clash });
    },
    'POST /api/start': async (body) => {
      needIdle(); needNoRestore(); needLinks();
      const { source, target } = links;
      const next = await Job.create({
        store, source, target, items: await chosen(body), live: Boolean(body.live), clash: body.clash,
        confirmReplace: body.confirmReplace ?? [], maxMBps: Math.max(0, Number(body.maxMBps) || 0),
        verifyAfter: ['full', 'quick'].includes(body.verifyAfter) ? body.verifyAfter : null, seen: Array.isArray(body.seen) ? body.seen.map(String) : null,
      });
      try {
        needIdle(); needNoRestore();
        if (links.source !== source || links.target !== target) throw new Problem('Something changed while this was starting', '', 'Try again.');
      } catch (err) { store.remove(next.state.id); throw err; }
      return startJob(next);
    },
    'POST /api/resume': ({ id }) => {
      needIdle(); needNoRestore(); needLinks();
      return startJob(Job.resume({ store, source: links.source, target: links.target, id }));
    },
    'POST /api/pause': () => { job?.pause(); return {}; },
    'POST /api/finish/check': () => { if (!job) throw new Problem('Live sync isn\'t running'); return job.missing(); },
    'POST /api/finish': () => { job?.finish(); return {}; },
    'POST /api/speed': ({ maxMBps }) => { if (job) { job.state.maxMBps = Math.max(0, Number(maxMBps) || 0); job.save(); } return {}; },
    'POST /api/verify': ({ mode }) => {
      needLinks();
      if (!job) throw new Problem('There is nothing to verify');
      if (!busy()) {
        // The servers may have been connected again since the move, and its own connections are closed then.
        for (const side of ['source', 'target']) {
          if (!sameIdentity(job.state[side], links[side].info)) throw new Problem('These aren\'t the two servers of this move', `It went from ${job.state.source.label} to ${job.state.target.label}.`, 'Connect those two again, on the same sides, then compare.');
        }
        Object.assign(job, { source: links.source, target: links.target });
      }
      job.startVerify(mode === 'quick' ? 'quick' : 'full');
      return {};
    },
    'POST /api/close': () => { needIdle(); job = null; return {}; },
    'POST /api/backup': async ({ side = 'source', db = null, folder, password = null }) => {
      const link = ready(side);
      const items = (await inventory(link.client)).filter((c) => !db || c.db === db);
      if (task?.running || links[side] !== link) throw new Problem('Something changed while this was starting', '', 'Try again.');
      return startTask(new BackupJob({ link, items, label: db ?? 'All databases', folder, password }), side, `${db ?? 'all databases'} on ${shown(link)}`);
    },
    'GET /api/backups': () => listBackups(schedules.files()),
    // Only what's in that list, so nothing else on this computer can be pointed at.
    'POST /api/backups/reveal': ({ file }) => { reveal(there(listBackups(schedules.files()).find((b) => b.file === file)?.file)); return {}; },
    'GET /api/schedules': () => schedules.view(),
    'POST /api/schedules/save': async ({ remember, ...body }) => { if (remember) await connections.remember(body.connection, true); await schedules.save(body); return schedules.view(); },
    'POST /api/schedules/turn': ({ id, on }) => { schedules.turn(id, on); return schedules.view(); },
    'POST /api/schedules/run': ({ id }) => { schedules.runNow(id); return schedules.view(); },
    'POST /api/schedules/remove': ({ id }) => { schedules.remove(id); return schedules.view(); },
    // Without the password of a locked one, only that it's locked.
    'POST /api/backup/inspect': async ({ file, password }) => { const items = await inspectBackup(String(file ?? ''), password); return { locked: !items, items: items ?? [] }; },
    ...Object.fromEntries(Object.entries({ check: CheckJob, unlock: UnlockJob }).map(([name, Job]) => [`POST /api/backup/${name}`, async ({ file, password = null }) => {
      const items = await inspectBackup(String(file ?? ''), password);
      if (!items) throw new Problem('This backup is locked', '', 'Type the password it was made with.');
      if (task?.running) throw new Problem('Something is already running', '', 'Cancel it or let it finish first.');
      return startTask(new Job({ file, password }), null, file);
    }])),
    'POST /api/restore': async ({ side, file, rename, only = null, password = null }) => {
      needIdle();
      const link = ready(side);
      if (!await inspectBackup(String(file ?? ''), password)) throw new Problem('This backup is locked', '', 'Type the password it was made with.');
      needIdle();
      if (task?.running || links[side] !== link) throw new Problem('Something changed while this was starting', '', 'Try again.');
      return startTask(new RestoreJob({ link, file, rename, only, password }), side, `${file} to ${shown(link)}`);
    },
    /** Any two databases, also on the same server. `left` and `right` are { side, db }. */
    'POST /api/compare': async ({ left, right, mode }) => {
      needIdle();
      const pair = [left, right].map((p) => ({ link: ready(p?.side), side: p.side, db: String(p.db ?? '') }));
      const [a, b] = await Promise.all(pair.map(({ link, db }) => sideOf(link, db, publicInfo(link).label)));
      needIdle();
      if (task?.running || pair.some(({ side, link }) => links[side] !== link)) throw new Problem('Something changed while this was starting', '', 'Try again.');
      return startTask(new CompareJob({ left: a, right: b, mode }), pair.map((p) => p.side), `${a.db} on ${shown(a.link)} with ${b.db} on ${shown(b.link)}`);
    },
    'POST /api/export': async ({ side = 'source', items = [], ...options }) => {
      const link = ready(side);
      const want = new Set(items);
      const chosenItems = (await inventory(link.client)).filter((c) => want.has(nsOf(c)));
      if (task?.running || links[side] !== link) throw new Problem('Something changed while this was starting', '', 'Try again.');
      return startTask(new ExportJob({ link, items: chosenItems, format: options.format, folder: options.folder, gzip: Boolean(options.gzip), exact: Boolean(options.exact), filter: String(options.filter ?? ''), limit: options.limit }), side, `${count(chosenItems.length, 'collection')} from ${shown(link)}`);
    },
    /** What was just searched for in Explore, all of it and not only the page that's shown. */
    'POST /api/explore/export': async ({ side, db, name, format, folder, gzip, ...search }) => {
      const link = ready(side);
      explore.place(db, name);
      const find = explore.everything(search);
      const items = (await inventory(link.client)).filter((c) => c.db === db && c.name === name);
      if (!items.length) throw new Problem('That collection doesn\'t exist any more');
      if (task?.running || links[side] !== link) throw new Problem('Something changed while this was starting', '', 'Try again.');
      return startTask(new ExportJob({ link, items, find, format, folder, gzip: Boolean(gzip) }), side, `${search.kind === 'steps' ? 'the result of an aggregation' : 'a search'} in ${db}.${name} on ${shown(link)}`);
    },
    'POST /api/import/inspect': (body) => inspectImport(body),
    'POST /api/import': async ({ side, file, db, name, header, delimiter, columns, sheet }) => {
      needIdle();
      const link = ready(side);
      const job = new ImportJob({ link, file, db: String(db ?? '').trim(), name: String(name ?? '').trim(), header: header !== false, delimiter, columns, sheet });
      return startTask(job, side, `${file} to ${job.db}.${job.name} on ${shown(link)}`);
    },
    'POST /api/task/cancel': () => { task?.cancel(); return {}; },
    'POST /api/task/clear': () => { if (task?.running) throw new Problem('It is still running'); task = null; return {}; },
    'POST /api/task/open': () => {
      show(there(task?.state.folder));
      return {};
    },
    'POST /api/task/reveal': () => {
      const { kind, file, folder, items } = task?.state ?? {};
      // An export of one collection is one file. More of them are together in a new folder.
      reveal(there(kind === 'export' ? path.join(folder, (items.length === 1 && items[0].file) || '') : file));
      return {};
    },
    'GET /api/jobs': () => store.list().map(summary),
    'POST /api/jobs/delete': ({ id }) => {
      if (job?.state.id === id) { needIdle(); job = null; }
      store.remove(String(id));
      return {};
    },
    'POST /api/ticket': () => ({ app: APP_NAME, ticket: key.ticket() }),
    'GET /api/news': () => allNews(),
    ...(updater ? {
      'GET /api/update': () => updater.view(),
      'POST /api/update/check': async () => { await updater.check(); return updater.view(); },
      'POST /api/update/start': () => { updater.start(); return updater.view(); },
      'POST /api/update/cancel': () => { updater.cancel(); return updater.view(); },
      'POST /api/update/turn': ({ on }) => { updater.turn(on); return updater.view(); },
      'POST /api/update/later': () => { updater.later(); return updater.view(); },
      'POST /api/update/seen': () => { updater.seen(); return updater.view(); },
    } : { 'GET /api/update': () => null }),
    'GET /api/login': () => login?.view() ?? null,
    'POST /api/login': async ({ on }) => {
      if (!login?.view().can) throw new Problem('MongoMan can\'t start by itself on this computer');
      try { await login.turn(on === true); } catch (err) { throw new Problem('This couldn\'t be changed', err.message, 'Check that you may change files in your own user folder.'); }
      return login.view();
    },
    // Outside the Windows app there's no window to talk about.
    'GET /api/desktop': () => (desktop ? { tray: desktop.tray, busy: work() } : null),
    'POST /api/desktop': ({ tray }) => {
      if (!desktop) throw new Problem('This is only for the Windows app');
      desktop.turn(tray === true);
      return { tray: desktop.tray, busy: work() };
    },
    'POST /api/quit': async () => { setTimeout(async () => { await shutdown(); onQuit(); }, 100); return {}; },
  };

  async function shutdown() {
    updater?.stop();
    task?.cancel();
    await Promise.all([clipboard.clear(), job?.pause(), task?.done, schedules.stop(), guard.stop()]);
    await Promise.all([drop('source'), drop('target'), watch.close()]);
    await servers.close();
  }

  function send(res, status, type, body) {
    res.writeHead(status, {
      'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    res.end(body);
  }

  const readBody = async (req) => {
    let text = '';
    req.setEncoding('utf8'); // A letter can be split between two chunks.
    for await (const chunk of req) { text += chunk; if (text.length > 5e6) throw new Problem('That request is too large'); }
    try { return text ? JSON.parse(text) : {}; } catch { throw new Problem('That request couldn\'t be read'); }
  };

  const server = http.createServer(async (req, res) => {
    try {
      // Other websites open in the same browser must not be able to reach this app.
      const { port } = server.address();
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return send(res, 403, 'text/plain', 'Forbidden');
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const given = req.headers['x-mongoman'];
        if (!given) return send(res, 403, 'text/plain', 'Forbidden');
        const locked = () => send(res, 401, 'application/json', JSON.stringify({ app: APP_NAME, locked: true }));
        if (url.pathname === '/api/key') { const value = key.trade((await readBody(req)).ticket); return value ? send(res, 200, 'application/json', JSON.stringify({ key: value })) : locked(); }
        if (!key.fits(given)) return locked();
        if (url.pathname === '/api/report') {
          const kinds = { html: ['text/html', reportHtml], csv: ['text/csv', reportCsv], json: ['application/json', reportJson] };
          const format = url.searchParams.get('format') ?? 'html';
          if (!Object.hasOwn(kinds, format)) return send(res, 404, 'text/plain', 'Not found');
          const [type, make] = kinds[format];
          return send(res, 200, type, make(store.load(url.searchParams.get('id') ?? '')));
        }
        const handler = routes[`${req.method} ${url.pathname}`];
        if (!handler) return send(res, 404, 'application/json', '{}');
        let body = {};
        const gone = new AbortController(); // Whoever asked has left, or pressed Stop.
        res.once('close', () => { if (!res.writableFinished) gone.abort(); });
        // Looking at how things are doesn't hold up an update, but everything else does.
        const counts = req.method === 'POST' && !url.pathname.startsWith('/api/update/') && !url.pathname.startsWith('/api/health');
        if (counts) asked++;
        try {
          if (counts && leaving) throw new Problem('MongoMan is being updated', '', 'Wait a moment, then try again.');
          if (req.method === 'POST') body = await readBody(req);
          return send(res, 200, 'application/json', JSON.stringify(await handler(body, gone.signal)));
        } catch (err) {
          if (gone.signal.aborted) return undefined;
          let clean = (t) => scrub(t, body.uri);
          for (const link of Object.values(links)) if (link) { const before = clean; clean = (t) => scrub(before(t), link.uri); }
          const problem = err instanceof Problem ? err : { title: 'Something went wrong', detail: err.message, fix: '' };
          const said = { title: clean(problem.title), detail: clean(problem.detail), fix: clean(problem.fix), direct: problem.direct };
          log(`${said.title}${said.detail ? `. ${said.detail}` : ''}`, { bad: true });
          return send(res, 400, 'application/json', JSON.stringify(said));
        } finally { if (counts) asked--; }
      }
      const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
      if (req.method !== 'GET' || !file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'text/plain', 'Not found');
      return send(res, 200, TYPES[path.extname(file)] ?? 'application/octet-stream', fs.readFileSync(file));
    } catch {
      if (!res.headersSent) send(res, 400, 'text/plain', 'Bad request');
    }
  });
  return { server, shutdown };
}
