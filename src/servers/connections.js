import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ConnectionString } from 'mongodb-connection-string-url';
import { Problem } from '../shared/connection.js';
import { readList, writeList } from '../shared/list-file.js';
import { Vault } from './vault.js';

const isSecret = (key, value) => /password|secret/i.test(key) || /token|password|secret/i.test(value);

/** Splits an address into the part that may be saved and its password. */
function split(uri) {
  let cs;
  try { cs = new ConnectionString(String(uri ?? '').trim()); } catch { throw new Problem('That address isn\'t a valid MongoDB connection string', '', 'It should start with mongodb:// or mongodb+srv://.'); }
  for (const [key, value] of cs.searchParams) {
    if (isSecret(key, value)) throw new Problem('This connection can\'t be saved', `Its "${key}" setting contains a secret, and secrets are never written to disk.`, 'Connect without giving it a name.');
  }
  const password = decodeURIComponent(cs.password);
  cs.password = '';
  return { address: cs.toString(), password };
}

/** The address as it can be shown to anyone: <password> stands where the password goes, and other secrets are hidden too. */
export function shareable(uri) {
  const cs = new ConnectionString(uri);
  const mark = randomUUID(); // The brackets would be encoded, so they're only put in at the end.
  if (cs.password) cs.password = mark;
  for (const [key, value] of [...cs.searchParams]) if (isSecret(key, value)) cs.searchParams.set(key, mark);
  return cs.toString().replaceAll(mark, '<password>');
}

export const hasPassword = (uri) => Boolean(new ConnectionString(uri).password);

/** Connections saved under a name. Passwords stay in memory, and go in the vault only when asked. */
export class Connections {
  #passwords = new Map();

  constructor(dir, keeper) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'connections.json');
    this.vault = new Vault(dir, keeper);
  }

  #read() { return readList(this.file); }
  #write(list) { writeList(this.file, list); }

  #change(id, patch) {
    const list = this.#read();
    const entry = list.find((c) => c.id === id);
    if (!entry) throw new Problem('That saved connection doesn\'t exist any more');
    Object.assign(entry, patch);
    this.#write(list);
    return entry;
  }

  static clean(name) {
    const text = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (!text) throw new Problem('Give the connection a name first');
    if (text.length > 60) throw new Problem('That name is too long', '', 'Use 60 characters or fewer.');
    return text;
  }

  /** Throws if this address or name couldn't be saved, so that's known before connecting. */
  check(name, uri) { Connections.clean(name); split(uri); }

  list() {
    return this.#read().sort((a, b) => b.usedAt - a.usedAt).map(({ id, name, address, asks }) => {
      const cs = new ConnectionString(address);
      return { id, name, address: cs.hosts.join(', '), user: decodeURIComponent(cs.username), atlas: cs.hosts.some((h) => h.endsWith('.mongodb.net')), needsPassword: asks && !this.#passwords.has(id) && !this.vault.has(id), hasPassword: asks, remembered: asks && this.vault.has(id) };
    });
  }

  name(id) { return this.#read().find((c) => c.id === id)?.name ?? null; }

  /** Saving an address that's already in the list renames it. */
  add(name, uri) {
    const clean = Connections.clean(name);
    const { address, password } = split(uri);
    const list = this.#read();
    let entry = list.find((c) => c.address === address);
    if (!entry) list.push(entry = { id: randomUUID(), address });
    Object.assign(entry, { name: clean, asks: Boolean(password), usedAt: Date.now() });
    this.#write(list);
    if (password) this.#passwords.set(entry.id, password); else this.vault.remove(entry.id);
    return entry.id;
  }

  rename(id, name) { this.#change(id, { name: Connections.clean(name) }); }

  /** Keeps the password after closing, or stops keeping it. Throws a Problem if this computer can't. */
  async remember(id, keep) {
    if (!keep) return this.vault.remove(id);
    const entry = this.#read().find((c) => c.id === id);
    const password = this.#passwords.get(id);
    if (!entry?.asks || !password) return undefined;
    try { await this.vault.save(id, entry.address, password); } catch {
      throw new Problem('The password couldn\'t be remembered', 'Your computer\'s password store didn\'t answer.', process.platform === 'linux' ? 'Install secret-tool (libsecret-tools) and make sure your keyring is unlocked. Until then, you type the password each time.' : 'You can carry on, and type the password next time.');
    }
    if (!this.#read().some((c) => c.id === id)) this.vault.remove(id); // Removed from the list meanwhile.
    return undefined;
  }

  remove(id) {
    this.vault.remove(id);
    this.#passwords.delete(id);
    this.#write(this.#read().filter((c) => c.id !== id));
  }

  /** The full address, using the given password, the one typed earlier or the remembered one. */
  async open(id, typed) {
    const entry = this.#read().find((c) => c.id === id);
    if (!entry) throw new Problem('That saved connection doesn\'t exist any more');
    if (!entry.asks) return entry.address;
    const password = typed || this.#passwords.get(id) || await this.vault.load(id, entry.address);
    if (!password) throw new Problem('This connection needs its password', this.vault.has(id) ? 'The remembered one couldn\'t be opened on this computer.' : '', 'Type the password, then connect.');
    const cs = new ConnectionString(entry.address);
    cs.password = encodeURIComponent(password);
    return cs.toString();
  }

  /** The address without its password. Works without knowing that password. */
  shareable(id) {
    const entry = this.#read().find((c) => c.id === id);
    if (!entry) throw new Problem('That saved connection doesn\'t exist any more');
    const cs = new ConnectionString(entry.address);
    if (entry.asks) cs.password = 'x';
    return shareable(cs.toString());
  }

  /** After connecting: keep the password until the app closes, and the address if it changed. True when a remembered password has to be locked again. */
  opened(id, uri) {
    const { address, password } = split(uri);
    const stale = this.vault.has(id) && (this.#read().find((c) => c.id === id)?.address !== address || (this.#passwords.has(id) && this.#passwords.get(id) !== password));
    this.#change(id, { address, usedAt: Date.now() });
    if (password) this.#passwords.set(id, password);
    return stale;
  }
}
