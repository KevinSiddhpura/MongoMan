// Opens the computer's own file manager, at a folder or with one file picked out.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function run([command, args, options = {}], failed = () => {}) {
  spawn(command, args, { stdio: 'ignore', detached: true, ...options }).on('error', failed).unref();
}

export function openFolder(folder) {
  run([{ win32: 'explorer.exe', darwin: 'open' }[process.platform] ?? 'xdg-open', [folder]]);
}

/** What shows a file in its folder. */
export function revealCommand(file, platform = process.platform) {
  // Explorer reads its own quotes, so Node.js has to leave them alone. Names of backups have spaces and commas in them.
  if (platform === 'win32') return ['explorer.exe', [`/select,"${file}"`], { windowsVerbatimArguments: true }];
  if (platform === 'darwin') return ['open', ['-R', file]];
  // Here a comma would start the next file.
  const url = pathToFileURL(file).href.replaceAll(',', '%2C');
  return ['dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1.ShowItems', `array:string:${url}`, 'string:']];
}

export function revealFile(file) {
  const command = revealCommand(file);
  if (command[0] !== 'dbus-send') return run(command);
  // Not every file manager on Linux can do this. The folder is the next best thing.
  const instead = () => openFolder(path.dirname(file));
  return spawn(command[0], command[1], { stdio: 'ignore' }).on('error', instead).on('exit', (code) => { if (code) instead(); }).unref();
}
