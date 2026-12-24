// How a server is doing right now. Everything here only reads.
import { get, keysOf } from '../shared/bson.js';
import { diagnose, Problem } from '../shared/connection.js';

const WAIT = 5000; // No question may keep a busy server occupied for longer than this.
const SLOW = 1_000_000; // One second, in microseconds.
const MB = 1024 * 1024;
const LIMITS = { memory: [95, 100], waiting: [10, 20], connections: [80, 95], disk: [80, 90], queue: [10, 100], delay: [100, 1000] };
const level = (value, [warn, bad]) => (value >= bad ? 'bad' : value >= warn ? 'warn' : 'good');
const worst = (list) => ['bad', 'warn', 'good'].find((l) => list.includes(l)) ?? null;
const percent = (part, all) => (all > 0 ? Math.min(100, Math.round((part / all) * 1000) / 10) : null);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const n = (v) => (v == null ? null : Number(v));

// ---------- asking ----------
const NOT_ALLOWED = [13, 8000]; // 8000 is how Atlas says no.
const NOT_KNOWN = [59, 115, 303, 40324];
/** A figure that can't be had is an answer too. Losing the server is not, so that's thrown. */
async function attempt(work) {
  try { return { value: await work() }; } catch (e) {
    if (NOT_ALLOWED.includes(e.code)) return { missing: 'permission' };
    if (NOT_KNOWN.includes(e.code)) return { missing: 'unsupported' };
    if (e.code === 50) return { missing: 'slow' };
    if (typeof e.code === 'number') return { missing: 'unsupported' };
    throw e;
  }
}
const ask = (link, db, command) => attempt(() => link.client.db(db).command({ ...command, maxTimeMS: WAIT }));
const status = async (link) => ({ ...(await ask(link, 'admin', { serverStatus: 1, metrics: 0, locks: 0, tcmalloc: 0, repl: 0 })), at: Date.now() });

/** Any database on the server can tell how full the disk is. Not everyone may ask about "admin". */
async function diskOf(link) {
  let last = { missing: 'unsupported' };
  const names = ['admin'];
  const listed = await attempt(async () => (await link.client.db('admin').command({ listDatabases: 1, nameOnly: true, authorizedDatabases: true, maxTimeMS: WAIT })).databases.map((d) => d.name));
  names.push(...(listed.value ?? []).filter((d) => !names.includes(d)).slice(0, 3));
  for (const name of names) {
    const got = await ask(link, name, { dbStats: 1 });
    if (!got.value) { last = got; continue; }
    // A sharded cluster answers for each shard. The fullest one matters most.
    const disks = Object.entries(got.value.raw ?? { '': got.value }).map(([shard, s]) => ({ shard: shard.split('/')[0] || null, used: n(s.fsUsedSize), total: n(s.fsTotalSize) })).filter((d) => d.total > 0);
    if (disks.length) return { value: disks.sort((a, b) => b.used / b.total - a.used / a.total)[0] };
  }
  return last;
}

// ---------- what's running ----------
const KIND = { find: 'Search', aggregate: 'Aggregation', count: 'Count', distinct: 'List of values', getMore: 'Reading results', insert: 'Adding documents', update: 'Changing documents', delete: 'Deleting documents', findAndModify: 'Changing a document', createIndexes: 'Building an index', mapReduce: 'Map-reduce' };
const BY_OP = { query: 'Search', getmore: 'Reading results', insert: 'Adding documents', update: 'Changing documents', remove: 'Deleting documents' };

/** The names of the fields something looks at. Never the values, which can be private. */
function fieldsIn(filter, found = new Set(), depth = 0) {
  if (depth > 4 || !filter || typeof filter !== 'object') return found;
  for (const key of keysOf(filter)) {
    if (['$and', '$or', '$nor'].includes(key)) for (const part of [].concat(get(filter, key))) fieldsIn(part, found, depth + 1);
    else if (!key.startsWith('$')) found.add(key);
  }
  return found;
}
function describeOp(op) {
  const own = op.command ?? {};
  const command = own.getMore ? op.cursor?.originatingCommand ?? own : own;
  const name = Object.keys(KIND).find((k) => command[k] !== undefined);
  const build = /^Index Build/.test(op.msg ?? '');
  const filter = command.filter ?? command.query ?? command.q ?? command.pipeline?.[0]?.$match ?? command.updates?.[0]?.q ?? command.deletes?.[0]?.q;
  const [db, ...rest] = String(op.ns ?? '').split('.');
  const collection = rest.join('.').replace(/^\$cmd.*/, '') || (typeof command[name] === 'string' ? command[name] : '');
  return {
    id: String(op.opid), kind: build ? KIND.createIndexes : KIND[name] ?? BY_OP[op.op] ?? 'Other work',
    ns: collection ? `${db}.${collection}` : db, seconds: Math.floor(n(op.microsecs_running) / 1_000_000),
    fields: [...fieldsIn(filter)].slice(0, 8), scan: /COLLSCAN/.test(op.planSummary ?? ''), waiting: Boolean(op.waitingForLock),
    app: String(op.appName ?? '').slice(0, 80) || null, from: String(op.client ?? op.client_s ?? '').replace(/:\d+$/, '') || null,
    progress: op.progress?.total > 0 ? Math.min(100, Math.floor((n(op.progress.done) / n(op.progress.total)) * 100)) : null,
  };
}
/** Leaves out what waits on purpose: connections checking in, live listeners and the server's own chores. */
export function isWork(op) {
  if (!op.active || !(n(op.microsecs_running) >= SLOW)) return false;
  if (/^Index Build/.test(op.msg ?? '')) return true;
  if (!op.client && !op.client_s) return false;
  const c = op.command ?? {};
  if (c.hello || c.isMaster || c.ismaster || (op.cursor?.tailable && op.cursor?.awaitData) || c.pipeline?.[0]?.$changeStream || op.cursor?.originatingCommand?.pipeline?.[0]?.$changeStream) return false;
  return !String(op.ns).startsWith('local.oplog');
}
async function running(link) {
  // Connections used as a source read in a stricter way, which this question doesn't allow.
  const list = (allUsers) => attempt(() => link.client.db('admin', { readConcern: { level: 'local' } }).aggregate([{ $currentOp: { allUsers, idleConnections: false } }], { maxTimeMS: WAIT }).toArray());
  let got = await list(true);
  const mine = Boolean(got.missing);
  if (mine) got = await list(false);
  if (!got.value) return got;
  const ops = got.value.filter(isWork).map(describeOp).sort((a, b) => b.seconds - a.seconds);
  return { value: { mine, total: ops.length, ops: ops.slice(0, 50) } };
}

// ---------- making sense of it ----------
const WHY = {
  permission: ['Your user isn\'t allowed to see this', 'Ask an admin to give it the "clusterMonitor" role. That role only reads.'],
  unsupported: ['This server doesn\'t share this', 'Smaller Atlas plans leave it out. Atlas shows its own figures under Metrics.'],
  slow: ['The server took too long to answer', 'It may be very busy. This page keeps trying.'],
  sharded: ['A sharded cluster keeps this on each shard', 'Connect to one shard directly to see it.'],
  measuring: ['Still measuring', 'This needs two readings, a few seconds apart.'],
};
const none = (why) => ({ level: null, missing: WHY[why][0], fix: WHY[why][1] });

function memory(s, host, sharded) {
  const cache = s.wiredTiger?.cache;
  const max = n(cache?.['maximum bytes configured']);
  if (!max) return none(sharded ? 'sharded' : 'unsupported');
  const used = n(cache['bytes currently in the cache']);
  const share = percent(used, max);
  const unsaved = percent(n(cache['tracked dirty bytes in the cache']) ?? 0, max);
  const [a, b] = [level(share, LIMITS.memory), level(unsaved, LIMITS.waiting)];
  const text = b === 'bad' ? 'Too many changes are waiting to be written to disk, so MongoDB is making your apps wait.'
    : b === 'warn' ? 'More changes than usual are waiting to be written to disk.'
      : a !== 'good' ? 'The working memory is full, so MongoDB has to keep making room before it can read more.'
        : share >= 70 ? 'This looks full, but it\'s normal. MongoDB keeps the data you use most in memory, and fills it to about 80%.'
          : 'There\'s plenty of room for the data you use most.';
  const fix = b !== 'good' ? 'Look for a large import, update or delete that\'s running. If it stays like this, the disk is too slow for the work.'
    : a !== 'good' ? 'If it stays like this, add memory or make searches read less with an index.' : '';
  return { level: worst([a, b]), percent: share, used, max, unsaved, process: s.mem?.resident ? n(s.mem.resident) * MB : null, computer: host?.system?.memSizeMB ? n(host.system.memLimitMB || host.system.memSizeMB) * MB : null, text, fix };
}
function connections(s) {
  if (!s.connections) return none('unsupported');
  const [open, left] = [n(s.connections.current), n(s.connections.available)];
  const share = percent(open, open + left);
  const l = level(share, LIMITS.connections);
  return { level: l, percent: share, open, max: open + left, active: n(s.connections.active),
    text: l === 'good' ? 'There\'s room for many more. Most open connections just wait until an app needs them.' : l === 'warn' ? 'Most of the connections this server allows are in use.' : 'Almost every connection is in use. New ones will soon be turned away.',
    fix: l === 'good' ? '' : 'Check for an app that opens a new connection for every request. It should open one and share it.' };
}
const PARTS = ['reads', 'writes', 'commands'];
/** Counters only ever grow, so how busy it is comes from the difference between two readings. */
function load(now, before, seconds) {
  const s = now;
  if (!s.opLatencies) return none('unsupported');
  // After a restart, or when another server answered, the two readings have nothing to do with each other.
  if (!before?.opLatencies || before.host !== s.host || n(before.pid) !== n(s.pid) || n(s.uptimeMillis) < n(before.uptimeMillis)) return none('measuring');
  const part = Object.fromEntries(PARTS.map((k) => {
    const ops = Math.max(0, n(s.opLatencies[k]?.ops ?? 0) - n(before.opLatencies[k]?.ops ?? 0));
    const time = Math.max(0, n(s.opLatencies[k]?.latency ?? 0) - n(before.opLatencies[k]?.latency ?? 0));
    return [k, { ops, rate: Math.round((ops / seconds) * 10) / 10, ms: ops ? Math.round(time / ops / 100) / 10 : null }];
  }));
  const queue = n(s.globalLock?.currentQueue?.total ?? 0);
  const slowest = Math.max(0, ...['reads', 'writes'].filter((k) => part[k].ops).map((k) => part[k].ms));
  const [a, b] = [level(queue, LIMITS.queue), level(slowest, LIMITS.delay)];
  const quiet = part.reads.ops + part.writes.ops === 0;
  return { level: worst([a, b]), rate: Math.round((part.reads.rate + part.writes.rate + part.commands.rate) * 10) / 10, reads: part.reads.rate, writes: part.writes.rate, other: part.commands.rate, readMs: part.reads.ms, writeMs: part.writes.ms, queue,
    text: a !== 'good' ? 'Work is arriving faster than the server can finish it, so some of it is waiting in line.'
      : b !== 'good' ? 'Nothing is waiting in line, but reads or writes take long to finish.'
        : quiet ? 'Nobody is reading or writing data right now.' : 'The server is keeping up. Nothing is waiting for long.',
    fix: a === 'good' && b === 'good' ? '' : 'Look at the slow operations below. A search that reads a whole collection is the usual cause.' };
}
function disk({ value: d, missing }) {
  if (!d) return none(missing);
  const share = percent(d.used, d.total);
  const l = level(share, LIMITS.disk);
  return { level: l, percent: share, used: d.used, max: d.total, free: d.total - d.used, shard: d.shard,
    text: l === 'good' ? 'There\'s enough free space.' : l === 'warn' ? 'The disk is filling up. Other programs on it count too.' : 'The disk is almost full. MongoDB stops when there\'s no space left.',
    fix: l === 'good' ? '' : 'Free some space or move to a larger disk. Deleting documents alone doesn\'t make the files smaller right away.' };
}
function slow({ value, missing }) {
  if (!value) return none(missing);
  const longest = value.ops[0]?.seconds ?? 0;
  return { ...value, level: value.mine ? null : longest >= 10 ? 'warn' : 'good' };
}

/** Turns raw answers into figures with an explanation. Kept apart from the asking, so every limit can be tested. */
export function judge({ now, before, seconds, host, disk: space, ops, sharded }) {
  const s = now.value;
  const parts = {
    memory: s ? memory(s, host, sharded) : none(now.missing), connections: s ? connections(s) : none(now.missing),
    load: s ? load(s, before, seconds) : none(now.missing), disk: disk(space), slow: slow(ops),
  };
  const levels = Object.values(parts).map((p) => p.level);
  return { ...parts, level: worst(levels), unknown: Object.values(parts).filter((p) => p.missing && p.missing !== WHY.measuring[0]).length };
}

// ---------- one reading ----------
const seen = new WeakMap();
async function read(link) {
  const kept = seen.get(link);
  try {
    let first = kept?.status && Date.now() - kept.status.at < 60_000 ? kept.status : null;
    if (!first) { first = await status(link); if (first.value) await pause(1000); }
    const [now, space, ops, host] = await Promise.all([status(link), diskOf(link), running(link), kept?.host ?? ask(link, 'admin', { hostInfo: 1 })]);
    const s = now.value;
    const view = { at: now.at, server: { host: s?.host ?? null, uptime: s ? n(s.uptime) : null, version: s?.version ?? link.info.version, cores: n(host.value?.system?.numCores) || null },
      ...judge({ now, before: first.value, seconds: Math.max(0.001, (now.at - first.at) / 1000), host: host.value, disk: space, ops, sharded: link.info.type === 'sharded' }) };
    return { status: now, host, view };
  } catch (e) {
    throw e instanceof Problem ? e : await diagnose(e, link.uri);
  }
}
/** Several tabs asking at once share one reading, so watching a server never adds up. */
export async function health(link) {
  const kept = seen.get(link);
  if (kept?.busy) return kept.busy;
  if (kept?.view && Date.now() - kept.view.at < 1000) return kept.view;
  const busy = read(link).then((got) => { seen.set(link, got); return got.view; }, (e) => { seen.delete(link); throw e; });
  seen.set(link, { ...kept, busy });
  return busy;
}
