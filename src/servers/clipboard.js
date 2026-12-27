import { spawn } from 'node:child_process';
import path from 'node:path';
import { Problem } from '../shared/connection.js';

/**
 * Puts a text on the clipboard, marked so that Windows keeps it out of its clipboard history and doesn't send it to
 * other devices. It then waits until its input closes, and takes the text off again if it's still there, trying for
 * a while when another program is using the clipboard. The input also closes when MongoMan crashes, so a password isn't left behind.
 * It uses no cmdlets such as Add-Type: to find those, PowerShell may first look through every module, which can take 20 seconds.
 */
const SCRIPT = `$ErrorActionPreference='Stop'; [void][Reflection.Assembly]::Load('System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089');
$in=[IO.StreamReader]::new([Console]::OpenStandardInput());
$text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($in.ReadLine()));
$data=[Windows.Forms.DataObject]::new(); $data.SetText($text);
foreach ($mark in 'ExcludeClipboardContentFromMonitorProcessing','CanIncludeInClipboardHistory','CanUploadToCloudClipboard','Clipboard Viewer Ignore') { $data.SetData($mark,[IO.MemoryStream]::new([byte[]](0,0,0,0))) };
[Windows.Forms.Clipboard]::SetDataObject($data,$true,10,100);
[Console]::Out.WriteLine('ok');
$in.ReadToEndAsync().Wait();
for ($i=0; $i -lt 20; $i++) { try { if ([Windows.Forms.Clipboard]::GetText() -ceq $text) { [Windows.Forms.Clipboard]::Clear() }; break } catch { [Threading.Thread]::Sleep(250) } }`;

/**
 * When Node.js crashes, Windows stops the programs it started, but not the ones those started. So cmd.exe starts
 * PowerShell here, and PowerShell is still there to clear the clipboard. It can't be detached, because it needs a console.
 */
const windows = () => {
  const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const line = `"${path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')}" -NoProfile -NonInteractive -Sta -Command "${SCRIPT.replaceAll('\n', ' ')}"`;
  return spawn(path.join(system, 'cmd.exe'), ['/d', '/s', '/c', `"${line}"`], { windowsHide: true, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'ignore'] });
};

/** Copies secrets without the page ever seeing them, and takes them off the clipboard after a while. */
export class Clipboard {
  #held = null; // { child, gone, timer }
  #last = Promise.resolve();

  /** `start` runs the program that holds the text, and can be replaced in tests. */
  constructor({ start = process.platform === 'win32' ? windows : null, seconds = 60, patience = 15_000 } = {}) { Object.assign(this, { start, seconds, patience }); }

  get can() { return Boolean(this.start); }

  /** One at a time, because an older copy of the same text would otherwise clear the newer one. */
  #queue(run) {
    const next = this.#last.then(run);
    this.#last = next.catch(() => {});
    return next;
  }

  copy(text) {
    return this.#queue(async () => {
      if (!this.can) throw new Problem('The password can only be copied on Windows', '', 'Copy the address without its password.');
      await this.#clear();
      const child = this.start();
      const held = { child, gone: new Promise((done) => { child.once('close', done); child.once('error', done); }) };
      child.stdin.on('error', () => {}); // It may stop before reading everything. Its answer tells.
      const answer = new Promise((done) => { let out = ''; child.stdout.setEncoding('utf8').on('data', (d) => { out += d; if (/^ok\r?\n/.test(out)) done(true); }); });
      child.stdin.write(`${Buffer.from(text).toString('base64')}\n`); // Not an argument, because other programs can see those.
      let late;
      const ok = await Promise.race([answer, held.gone.then(() => false), new Promise((done) => { late = setTimeout(done, this.patience, false); })]);
      clearTimeout(late);
      if (!ok) {
        child.stdin.end();
        child.kill();
        throw new Problem('The address couldn\'t be copied', 'Windows didn\'t let MongoMan use the clipboard.', 'Another program may be using it. Try again in a moment.');
      }
      this.#held = held;
      held.timer = setTimeout(() => { this.#queue(() => (this.#held === held ? this.#clear() : undefined)); }, this.seconds * 1000);
      held.timer.unref();
    });
  }

  /** Takes it off the clipboard, unless something else was copied since. Never waits for long. */
  clear() { return this.#queue(() => this.#clear()); }
  async #clear() {
    const held = this.#held;
    if (!held) return;
    this.#held = null;
    clearTimeout(held.timer);
    held.child.stdin.end();
    let late;
    await Promise.race([held.gone, new Promise((done) => { late = setTimeout(done, 5000); })]);
    clearTimeout(late);
  }
}
