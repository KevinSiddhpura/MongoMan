// Starting with the computer: one small file in the place where Windows, macOS or Linux looks when somebody signs in.
// It needs no admin rights, and deleting that file turns it off too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceFile } from './shared/list-file.js';

const xml = (t) => t.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

const startup = (env) => path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');

/** Where the file goes and what's in it. `mark` is how this copy of MongoMan recognises its own. */
export function entry(root, { platform = process.platform, env = process.env, home = os.homedir(), node = process.execPath } = {}) {
  const start = path.join(root, 'src', 'start.js');
  const port = /^\d{1,5}$/.test(env.PORT ?? '') ? env.PORT : null;
  if (platform === 'win32') {
    if (!env.APPDATA) return null;
    const quote = (t) => `"${t.replaceAll('%', '%%')}"`;
    const file = path.join(startup(env), 'MongoMan.cmd');
    const [n, s] = [quote(node), quote(start)];
    // Does nothing if the MongoMan folder is gone.
    const text = ['@echo off', 'chcp 65001 >nul', 'rem Starts MongoMan in the background when you sign in. Turn this off in MongoMan, under Settings.', ...(port ? [`set "PORT=${port}"`] : []), `if not exist ${s} exit /b`, `if exist ${n} (${n} ${s} --background) else (node ${s} --background)`, 'exit', ''].join('\r\n');
    return { file, text, mark: s };
  }
  if (platform === 'darwin') {
    const s = `<string>${xml(start)}</string>`;
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>mongoman</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string>${s}<string>--background</string></array>
${port ? `  <key>EnvironmentVariables</key><dict><key>PORT</key><string>${port}</string></dict>\n` : ''}  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict></plist>
`;
    return { file: path.join(home, 'Library', 'LaunchAgents', 'mongoman.plist'), text, mark: s };
  }
  // The file format takes one backslash off first, and the quotes take off another.
  const quote = (t) => `"${t.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;
  const s = quote(start);
  return { file: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart', 'mongoman.desktop'), text: `[Desktop Entry]\nType=Application\nName=MongoMan\nComment=Starts MongoMan in the background\nExec=${port ? `env PORT=${port} ` : ''}${quote(node)} ${s} --background\nTerminal=false\n`, mark: s };
}

export class Login {
  constructor(root, options) {
    this.entry = entry(root, options);
    // Node.js may have moved since, for example after an update of it.
    try { if (this.view().on && this.#read() !== this.entry.text) this.turn(true); } catch { /* It still works the way it was, or can be turned on again. */ }
  }
  #read() { try { return fs.readFileSync(this.entry.file, 'utf8'); } catch { return null; } }
  /** `other` means that a MongoMan in a different folder starts now. */
  view() {
    const now = this.entry && this.#read();
    const on = Boolean(now?.includes(this.entry.mark));
    return { can: Boolean(this.entry), on, other: Boolean(now) && !on };
  }
  turn(on) {
    if (on) { fs.mkdirSync(path.dirname(this.entry.file), { recursive: true }); replaceFile(this.entry.file, this.entry.text); }
    else if (this.view().on) fs.rmSync(this.entry.file, { force: true });
  }
}

/**
 * The same for the Windows app: a shortcut to MongoMan.exe, so Windows lists it with its own name and icon.
 * `make(file)` writes that shortcut. Only the window's process can, so server.js asks it to.
 */
export class AppLogin {
  constructor(exe, make, { env = process.env } = {}) {
    Object.assign(this, { exe, make, folder: env.APPDATA ? startup(env) : null });
    if (this.folder) [this.file, this.script] = ['MongoMan.lnk', 'MongoMan.cmd'].map((name) => path.join(this.folder, name));
  }
  view() {
    if (!this.folder) return { can: false, on: false, other: false };
    let now = null;
    try { now = fs.readFileSync(this.file); } catch { /* It's off. */ }
    const on = Boolean(now?.includes(Buffer.from(this.exe, 'utf16le')));
    // A copy that runs in a console has a script there instead.
    return { can: true, on, other: !on && (now !== null || fs.existsSync(this.script)) };
  }
  async turn(on) {
    if (on) {
      fs.mkdirSync(this.folder, { recursive: true });
      await this.make(this.file);
      fs.rmSync(this.script, { force: true }); // Otherwise two would start.
    } else if (this.view().on) fs.rmSync(this.file, { force: true });
  }
}
