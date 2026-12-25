import { MongoClient, MongoNetworkError } from 'mongodb';
import { ConnectionString } from 'mongodb-connection-string-url';

/** An error with a plain-words title, detail and fix. */
export class Problem extends Error {
  constructor(title, detail = '', fix = '', extra = {}) {
    super(title);
    Object.assign(this, { title, detail, fix, ...extra });
  }
}

/** Remove anything that could be a credential before text is shown or stored. */
export function scrub(text, uri) {
  let out = String(text ?? '').replace(/(mongodb(?:\+srv)?:\/\/)[^@\s/]*@/gi, '$1***@');
  try {
    const { password } = new ConnectionString(uri);
    for (const secret of [password, decodeURIComponent(password)]) if (secret) out = out.replaceAll(secret, '***');
  } catch { /* not a usable uri: nothing to look for */ }
  return out;
}

function parse(uri) {
  try {
    return new ConnectionString(String(uri ?? '').trim());
  } catch {
    throw new Problem('That address isn\'t a valid MongoDB connection string',
      'It should start with mongodb:// or mongodb+srv://.',
      'If the password contains characters like @ : / or %, they must be URL-encoded (for example @ becomes %40).');
  }
}

function directUri(uri, host) {
  const cs = parse(uri);
  cs.hosts = [host];
  cs.searchParams.delete('replicaSet');
  cs.searchParams.set('directConnection', 'true');
  return cs.toString();
}

async function hello(client) {
  const admin = client.db('admin');
  try {
    return await admin.command({ hello: 1 });
  } catch (err) {
    if (err.code !== 59) throw err;
    return admin.command({ isMaster: 1 });
  }
}

/** Ask one host who it is, without credentials. Resolves to null if it can't be reached. */
async function probe(uri, host) {
  const cs = parse(directUri(uri, host));
  cs.username = '';
  cs.password = '';
  for (const key of [...cs.searchParams.keys()]) if (/^auth/i.test(key)) cs.searchParams.delete(key);
  let client;
  try {
    client = new MongoClient(cs.toString(), { serverSelectionTimeoutMS: 4000, connectTimeoutMS: 4000 });
    await client.connect();
    return { host, hello: await hello(client) };
  } catch {
    return null;
  } finally {
    await client?.close().catch(() => {});
  }
}

const isPrimary = (h) => Boolean(h.isWritablePrimary ?? h.ismaster);

export async function diagnose(err, uri) {
  const cs = parse(uri);
  const raw = scrub(err?.message, uri);
  const servers = [...(err?.reason?.servers?.entries?.() ?? [])];
  const messages = [raw, ...servers.map(([, s]) => scrub(s.error?.message, uri))].join(' ');
  const atlas = cs.hosts.some((h) => h.endsWith('.mongodb.net'));

  if (err?.code === 18 || err?.code === 8000 || /authentication failed|bad auth/i.test(messages)) {
    return new Problem('Wrong username or password', 'The server was reached, but it refused the login.',
      'Check the username and password. If the user was created in the "admin" database, add authSource=admin to the address.');
  }
  if (/wire version/i.test(messages)) {
    return new Problem('This MongoDB server is too old for this app', raw,
      'This app supports MongoDB 4.4 and newer. Upgrade the server first, or use mongodump and mongorestore from that server\'s era.');
  }
  if (/querySrv|queryTxt|SRV/i.test(messages) && cs.isSRV) {
    return new Problem('The mongodb+srv address couldn\'t be looked up', raw,
      'Check the address for typos. Some networks block SRV lookups: try another DNS server, or use the standard mongodb:// address.');
  }

  if (!cs.isSRV) {
    const answers = (await Promise.all(cs.hosts.map((h) => probe(uri, h)))).filter(Boolean);
    const best = answers.find((a) => isPrimary(a.hello)) ?? answers[0];
    if (best) {
      const h = best.hello;
      const wanted = cs.searchParams.get('replicaSet');
      if (h.isreplicaset && !h.setName) {
        return new Problem('This server is meant to be a replica set but was never set up',
          `${best.host} was started with a replica set name, but the set hasn't been initiated.`,
          'Connect to it with mongosh and run rs.initiate(), then try again.');
      }
      if (wanted && h.setName !== wanted) {
        return new Problem('The replica set name doesn\'t match',
          h.setName ? `The address says "${wanted}", but the server's set is called "${h.setName}".`
            : `The address says "${wanted}", but this server isn't part of a replica set.`,
          h.setName ? `Change replicaSet=${wanted} to replicaSet=${h.setName}.` : 'Remove replicaSet from the address.');
      }
      if (h.setName) {
        const announced = h.hosts ?? [];
        const unreachable = announced.filter((name) => !cs.hosts.includes(name));
        if (unreachable.length) {
          return new Problem('The replica set gives out addresses this PC can\'t reach',
            `${best.host} answers, but it tells clients to use: ${announced.join(', ')}. At least one needed address can't be reached from here.`,
            isPrimary(h)
              ? `Connect directly to ${best.host} instead. That works, but it won't follow a failover to another member.`
              : `Connect directly to ${best.host} for reading only: it's a secondary, so it can be a source but not a target. The lasting fix is to make those names resolve from this PC.`,
            { direct: best.host });
        }
        return new Problem('The replica set has no primary right now', `Members: ${announced.join(', ')}.`,
          'Run rs.status() on a member. A primary needs a majority of members to be up and able to reach each other.');
      }
    }
  }

  if (/ENOTFOUND|EAI_AGAIN/.test(messages)) {
    return new Problem('That server name couldn\'t be found', raw, 'Check the hostname for typos, and connect your VPN if the server is on a private network.');
  }
  if (atlas) {
    return new Problem('Atlas didn\'t accept the connection', raw,
      'Most often your IP address isn\'t on the project\'s access list: in Atlas, open Network Access and add it. Also check that the cluster isn\'t paused.');
  }
  if (/ECONNREFUSED/.test(messages)) {
    return new Problem('Nothing is listening at that address', raw, 'Check that MongoDB is running, that the port is right, and that its bindIp setting allows this PC.');
  }
  if (/certificate|TLS|SSL/i.test(messages)) {
    return new Problem('The secure (TLS) connection failed', raw, 'Check whether the server requires TLS, and whether its certificate is trusted by this PC.');
  }
  return new Problem('Couldn\'t connect', raw, 'Check the address, the firewall, and that the server is running.');
}

async function describe(client, uri) {
  const h = await hello(client);
  const admin = client.db('admin');
  const { version } = await admin.command({ buildInfo: 1 });
  const cs = parse(uri);
  const sharded = h.msg === 'isdbgrid';
  let clusterId = null;
  if (sharded) {
    clusterId = await client.db('config').collection('version').findOne().then((v) => v?.clusterId?.toString() ?? null).catch(() => null);
  }
  return {
    type: sharded ? 'sharded' : h.setName ? 'replicaSet' : 'standalone',
    setName: h.setName ?? null,
    hosts: (h.hosts ?? cs.hosts).map((x) => x.toLowerCase()).sort(),
    version,
    writable: sharded || isPrimary(h),
    direct: cs.searchParams.get('directConnection') === 'true',
    atlas: cs.hosts.some((x) => x.endsWith('.mongodb.net')),
    processId: h.topologyVersion?.processId?.toString() ?? null,
    clusterId,
    label: cs.hosts.join(','),
  };
}

/** A connection that broke while nobody used it, such as after the computer slept, only shows with the next question. The second one gets a new connection. */
export const twice = (ask) => ask().catch((err) => { if (err instanceof MongoNetworkError) return ask(); throw err; });

/** Asks a connection that's already open whether the server still answers, and whether it still takes changes. Three seconds is long enough, because the other way is to connect again. */
export async function recheck({ client, info }) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('No answer')), 3000); });
  const h = await Promise.race([twice(() => hello(client)), late]).finally(() => clearTimeout(timer));
  Object.assign(info, { writable: info.type === 'sharded' || isPrimary(h), processId: h.topologyVersion?.processId?.toString() ?? null });
}

/** Connect and identify a deployment. role is 'source' or 'target'. Throws Problem. */
export async function connect(uri, { role, direct = null } = {}) {
  let address = parse(uri).toString();
  if (direct) address = directUri(address, direct);
  let client;
  try {
    client = new MongoClient(address, {
      appName: 'mongoman', serverSelectionTimeoutMS: 8000, readPreference: 'primary',
      ...(role === 'source' ? { readConcern: { level: 'majority' } } : { writeConcern: { w: 'majority' } }),
    });
    await client.connect();
    await client.db('admin').command({ ping: 1 });
    return { client, uri: address, info: await describe(client, address) };
  } catch (err) {
    await client?.close().catch(() => {});
    throw err instanceof Problem ? err : await diagnose(err, address);
  }
}

/** True when two connections lead to the same data. */
export function sameDeployment(a, b) {
  // A set has one primary, so two different writable processes are two different deployments,
  // even if both sets use the same name and internal hostnames (common with Docker).
  if (a.processId && b.processId && a.type !== 'sharded' && b.type !== 'sharded' && a.writable && b.writable) return a.processId === b.processId;
  if (a.processId && a.processId === b.processId) return true;
  if (a.clusterId && a.clusterId === b.clusterId) return true;
  return sameIdentity(a, b);
}

/** Weaker check, usable across restarts: same kind, same set name, at least one shared host. */
export function sameIdentity(a, b) {
  return a.type === b.type && a.setName === b.setName && a.hosts.some((h) => b.hosts.includes(h));
}
