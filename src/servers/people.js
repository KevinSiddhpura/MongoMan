// Copies database users and the roles made for them. Passwords come along when the server lets us:
// MongoDB stores them scrambled, so they're never seen here, never sent to the page and never logged.
import { canonical } from '../shared/bson.js';
import { validDbName } from '../move/check.js';
import { Problem, sameDeployment } from '../shared/connection.js';

const EXACT = { promoteValues: false, promoteLongs: false, promoteBuffers: false };
const SAFE = { writeConcern: { w: 'majority', wtimeout: 30_000 } };
const DENIED = new Set([13, 8000]); // refused, on a normal server and on Atlas
const code = (err) => Number(err.code?.value ?? err.code); // wrapped when exact types were asked for
const idOf = (db, name) => `${db}.${name}`;

/** Every user and custom role. `secret` tells whether the scrambled passwords could be read too. */
async function readAll(link) {
  const admin = link.client.db('admin');
  if (!link.info.atlas) try {
    const [users, roles] = await Promise.all(['system.users', 'system.roles'].map((c) => admin.collection(c).find({}, EXACT).toArray()));
    return { users, roles, secret: true };
  } catch (err) { if (!DENIED.has(code(err))) throw err; }
  try {
    const { users } = await admin.command({ usersInfo: { forAllDBs: true } }, EXACT);
    const { databases } = await admin.admin().listDatabases({ nameOnly: true });
    const roles = await Promise.all([...new Set(['admin', ...databases.map((d) => d.name)])].filter((db) => !['local', 'config'].includes(db))
      .map(async (db) => (await link.client.db(db).command({ rolesInfo: 1, showPrivileges: true, showAuthenticationRestrictions: true, showBuiltinRoles: false }, EXACT)).roles));
    // Limits on where somebody may log in from are only told when asked by name. Without them a copy would allow more.
    const limits = users.length ? (await admin.command({ usersInfo: users.map((u) => ({ user: u.user, db: u.db })), showAuthenticationRestrictions: true }, EXACT)).users : [];
    const limit = new Map(limits.map((u) => [idOf(u.db, u.user), u.authenticationRestrictions]));
    return { users: users.map((u) => ({ ...u, authenticationRestrictions: limit.get(idOf(u.db, u.user)) })), roles: roles.flat(), secret: false };
  } catch (err) {
    if (link.info.atlas) throw new Problem('Atlas keeps its users on its own website', 'They can\'t be read or added from here.', 'In Atlas, open Database Access. You can add or look up users there.');
    if (DENIED.has(code(err))) throw new Problem(`This login isn't allowed to see the users of ${link.info.label}`, 'The server refused to list them.', 'Connect with a user that has the root role, or the backup role for the server you copy from.');
    throw err;
  }
}

/** The same user or role, with the names that databases have on the target. */
const renamed = (rename) => {
  const db = (name) => (Object.hasOwn(rename, name) ? rename[name] : name);
  const roles = (list = []) => list.map((r) => ({ ...r, db: db(r.db) }));
  return {
    user: (u) => ({ ...u, _id: idOf(db(u.db), u.user), db: db(u.db), roles: roles(u.roles) }),
    role: (r) => ({ ...r, _id: idOf(db(r.db), r.role), db: db(r.db), roles: roles(r.roles), privileges: (r.privileges ?? []).map((p) => (p.resource.db ? { ...p, resource: { ...p.resource, db: db(p.resource.db) } } : p)) }),
  };
};
const allows = (r) => [...(r.privileges ?? []).map((p) => canonical({ resource: p.resource, actions: [...p.actions].sort() })), ...(r.roles ?? []).map((x) => idOf(x.db, x.role))].sort().join();

async function compare(source, target, rename) {
  if (sameDeployment(source.info, target.info)) throw new Problem('Both sides are the same server', 'There\'s nothing to copy.', 'Use a different server for one of the two sides.');
  if (Object.entries(rename).some((names) => !names.every(validDbName))) throw new Problem('A database can\'t have that name', Object.values(rename).join(', '));
  if (target.info.atlas) throw new Problem('Atlas keeps its users on its own website', 'They can\'t be added from here.', 'In Atlas, open Database Access and add the users your app needs.');
  const [from, to] = await Promise.all([readAll(source), readAll(target)]);
  const change = renamed(rename);
  const there = new Set(to.users.map((u) => idOf(u.db, u.user)));
  const theirRoles = new Map(to.roles.map((r) => [idOf(r.db, r.role), r]));
  const roles = new Map(from.roles.map(change.role).map((r) => [r._id, r]));
  /** The custom roles that this list needs, and the ones those need, that aren't on the target yet. */
  const needs = (list, found = new Set()) => {
    for (const { db, role } of list) { const id = idOf(db, role); if (found.has(id) || !roles.has(id) || theirRoles.has(id)) continue; found.add(id); needs(roles.get(id).roles, found); }
    return found;
  };
  return { users: from.users.map(change.user), was: from.users, secret: from.secret, there, theirRoles, roles, needs };
}

/** What the page shows. Nothing about passwords is in here, except whether they can come along. */
export async function listPeople(source, target, rename = {}) {
  const { users, was, secret, there, theirRoles, roles, needs } = await compare(source, target, rename);
  return {
    secret, renamed: Object.entries(rename).filter(([a, b]) => a !== b),
    users: users.map((u, i) => ({
      id: u._id, user: u.user, db: u.db, before: was[i].db === u.db ? null : was[i].db, there: there.has(u._id), outside: u.db === '$external',
      roles: u.roles.map(({ role, db }) => ({ role, db, custom: roles.has(idOf(db, role)) })), limited: Boolean(u.authenticationRestrictions?.length), brings: [...needs(u.roles)],
    })).sort((a, b) => a.id.localeCompare(b.id)),
    roles: [...roles.values()].map((r) => ({ id: r._id, there: theirRoles.has(r._id), differs: theirRoles.has(r._id) && allows(theirRoles.get(r._id)) !== allows(r) })),
  };
}

/** Adds users that aren't on the target yet. `passwords` has a new one for each user that shouldn't keep the old. */
export async function copyPeople(source, target, { users: wanted, passwords = {}, rename = {} }) {
  if (!target.info.writable) throw new Problem('The target is read-only', '', 'Connect to the primary.');
  const want = new Set(Array.isArray(wanted) ? wanted : []);
  const { users, secret, there, roles, needs } = await compare(source, target, rename);
  const chosen = users.filter((u) => want.has(u._id) && !there.has(u._id));
  if (!chosen.length) throw new Problem('There is nobody to copy', '', 'Tick at least one user that isn\'t on the target yet.');
  const fresh = (u) => (Object.hasOwn(passwords, u._id) ? String(passwords[u._id]) : '');
  const keep = chosen.filter((u) => !fresh(u) && u.db !== '$external');
  if (keep.length && !secret) throw new Problem(`${keep[0].user} needs a new password`, 'The old one can\'t be read with this login.', 'Type one for each user you ticked.');
  const extra = [...needs(chosen.flatMap((u) => u.roles))].map((id) => roles.get(id));
  // Those a role is built on come first.
  const ordered = [];
  const add = (r) => { if (ordered.includes(r)) return; for (const x of r.roles) { const base = extra.find((e) => e._id === idOf(x.db, x.role)); if (base) add(base); } ordered.push(r); };
  extra.forEach(add);
  const done = { users: [], roles: [] };
  // An error may repeat what was sent, and that's nobody's business.
  const clean = (text) => (/storedKey|serverKey/.test(text) ? 'The server refused it' : Object.values(passwords).reduce((t, p) => (p ? t.replaceAll(String(p), '***') : t), text));
  const step = async (what, work) => {
    try { await work(); } catch (err) {
      if (err instanceof Problem) throw err;
      const so = done.users.length + done.roles.length ? ` Already added: ${[...done.roles, ...done.users].join(', ')}.` : ' Nothing was added.';
      if (DENIED.has(code(err))) throw new Problem('The target login isn\'t allowed to add users', `${what} was refused.${so}`, keep.length ? 'Connect to the target with a user that has the root or restore role. Or choose to give everyone a new password, which only needs userAdminAnyDatabase.' : 'Connect to the target with a user that has the root or userAdminAnyDatabase role.');
      throw new Problem(`${what} couldn't be added`, `${clean(err.message)}.${so}`, 'Fix that, then look at the list again.');
    }
  };
  for (const r of ordered) await step(`The role ${r.role}`, async () => {
    await target.client.db(r.db).command({ createRole: r.role, privileges: r.privileges, roles: r.roles, ...(r.authenticationRestrictions?.length ? { authenticationRestrictions: r.authenticationRestrictions } : {}), ...SAFE });
    done.roles.push(r._id);
  });
  for (const u of chosen.filter((c) => !keep.includes(c))) await step(`The user ${u.user}`, async () => {
    const outside = u.db === '$external';
    await target.client.db(u.db).command({ createUser: u.user, ...(outside ? {} : { pwd: fresh(u) }), roles: u.roles, ...(u.customData ? { customData: u.customData } : {}), ...(u.authenticationRestrictions?.length ? { authenticationRestrictions: u.authenticationRestrictions } : {}), ...SAFE });
    done.users.push(u._id);
  });
  if (keep.length) await step('Copying users with their passwords', () => bringOver(target, keep, done));
  return done;
}

/** The way MongoDB's own mongorestore does it: put them aside for a moment, and let the server take them in. */
async function bringOver(target, users, done) {
  const admin = target.client.db('admin');
  const name = 'tempusers'; // the only name a login with just the restore role may use
  try { await admin.command({ create: name }); } catch (err) {
    if (code(err) !== 48) throw err;
    throw new Problem('Something else is adding users to the target right now', 'There\'s already a collection called "tempusers" in the admin database. MongoDB\'s own restore tool uses it too.', 'Wait until that\'s done. If nothing is running, delete that collection, or give everyone a new password instead.');
  }
  try {
    await admin.collection(name).insertMany(users, SAFE);
    await admin.command({ _mergeAuthzCollections: 1, tempUsersCollection: `admin.${name}`, db: '', drop: false, ...SAFE });
  } finally { await admin.dropCollection(name).catch(() => {}); }
  // The server doesn't mention users it left out, so look.
  const { users: now } = await admin.command({ usersInfo: users.map((u) => ({ user: u.user, db: u.db })) });
  const arrived = new Set(now.map((u) => idOf(u.db, u.user)));
  for (const u of users) if (arrived.has(u._id)) done.users.push(u._id);
  const lost = users.filter((u) => !arrived.has(u._id));
  if (lost.length) throw new Problem(`${lost.length === 1 ? 'One user wasn\'t' : `${lost.length} users weren't`} accepted by the target`, lost.map((u) => u._id).join(', '), 'Try again, and give them a new password.');
}
