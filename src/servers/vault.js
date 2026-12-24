import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../shared/list-file.js';

/** The key is gone for good, such as when the data folder came from another computer. */
export class KeyLost extends Error {}

/** Runs a system program. Secrets go through its input, because other programs can see its arguments. */
function run(file, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 30_000 });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stdin.on('error', () => {}); // It may stop before reading everything. The exit code tells.
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: out.trim() }));
    child.stdin.end(input);
  });
}

const windows = async (verb, text) => {
  const file = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); try { $o=[Security.Cryptography.ProtectedData]::${verb}($in,$null,'CurrentUser') } catch { exit 3 }; [Console]::Out.Write([Convert]::ToBase64String($o))`;
  const { code, out } = await run(file, ['-NoProfile', '-NonInteractive', '-Command', script], text);
  if (code === 3 && verb === 'Unprotect') throw new KeyLost();
  if (code !== 0 || !out) throw new Error('Windows couldn\'t protect the password');
  return out;
};

/**
 * Where the key that locks the passwords is kept: something only this person's sign-in can open.
 * `put` returns what to write next to the passwords, and `get` turns that back into the key.
 */
const KEEPERS = {
  win32: { put: (id, key) => windows('Protect', key), get: (id, note) => windows('Unprotect', note) },
  darwin: {
    async put(id, key) {
      // Interactive mode reads the command, and so the key, from the input. It exits with 0 even when a command fails.
      await run('/usr/bin/security', ['-i'], `add-generic-password -U -a ${id} -s MongoMan -w ${key}\n`);
      if (await KEEPERS.darwin.get(id) !== key) throw new Error('The Keychain didn\'t keep the key');
      return 'keychain';
    },
    async get(id) {
      const { code, out } = await run('/usr/bin/security', ['find-generic-password', '-a', id, '-s', 'MongoMan', '-w']);
      if (code === 44) throw new KeyLost();
      if (code !== 0 || !out) throw new Error('The Keychain didn\'t open');
      return out;
    },
  },
  linux: {
    async put(id, key) {
      const { code } = await run('secret-tool', ['store', '--label=MongoMan', 'app', 'MongoMan', 'id', id], key);
      if (code !== 0) throw new Error('The keyring didn\'t keep the key');
      return 'keyring';
    },
    async get(id) {
      const { code, out } = await run('secret-tool', ['lookup', 'app', 'MongoMan', 'id', id]);
      if (code !== 0 || !out) throw new Error('The keyring didn\'t open');
      return out;
    },
  },
};

/** Passwords the user asked to remember, encrypted with a key that the operating system looks after. */
export class Vault {
  #key = null; // { id, key: Promise<Buffer> }

  constructor(dir, keeper = KEEPERS[process.platform]) {
    this.file = path.join(dir, 'passwords.json');
    this.keeper = keeper;
  }

  #read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data?.id && data.note && data.items && typeof data.items === 'object') return data;
    } catch (err) { if (err.code && err.code !== 'ENOENT') throw err; }
    return null;
  }

  #write(data) { replaceFile(this.file, JSON.stringify(data, null, 2)); }

  #open({ id, note }) {
    if (this.#key?.id !== id) {
      const key = this.keeper.get(id, note).then((text) => Buffer.from(text, 'base64'));
      key.catch(() => { if (this.#key?.key === key) this.#key = null; }); // So the next try asks again.
      this.#key = { id, key };
    }
    return this.#key.key;
  }

  async #create() {
    if (!this.keeper) throw new Error('This system has no password store');
    const id = randomUUID();
    const key = randomBytes(32);
    const note = await this.keeper.put(id, key.toString('base64'));
    const data = { id, note, items: {} };
    this.#write(data);
    this.#key = { id, key: Promise.resolve(key) };
    return key;
  }

  has(id) { return Object.hasOwn(this.#read()?.items ?? {}, id); }

  /** One at a time, so two passwords saved together can't each make their own key. */
  #last = Promise.resolve();
  save(id, address, password) {
    const next = this.#last.then(async () => {
      const data = this.#read();
      let key;
      try { key = data ? await this.#open(data) : await this.#create(); } catch (err) {
        if (!(err instanceof KeyLost)) throw err;
        key = await this.#create(); // The old passwords can't be read by anyone any more.
      }
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(bind(id, address));
      const text = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
      const now = this.#read();
      now.items[id] = Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64');
      this.#write(now);
    });
    this.#last = next.catch(() => {});
    return next;
  }

  /** The password, or null when there's none that can be opened for this address. */
  async load(id, address) {
    const data = this.#read();
    if (!data || !Object.hasOwn(data.items, id)) return null;
    try {
      const key = await this.#open(data);
      const all = Buffer.from(data.items[id], 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(bind(id, address)).setAuthTag(all.subarray(12, 28));
      return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8');
    } catch { return null; }
  }

  remove(id) {
    const data = this.#read();
    if (!data || !Object.hasOwn(data.items, id)) return;
    delete data.items[id];
    this.#write(data);
  }
}
/** Ties a password to its server, so editing the address in the list can't send it somewhere else. */
const bind = (id, address) => Buffer.from(JSON.stringify([id, address]));
