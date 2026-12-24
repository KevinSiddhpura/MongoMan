// Where things are on this computer. Everything is inside the MongoMan folder.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..');
/** Where a person's own things go. The Windows app keeps its files one folder deeper, so it says where this is. */
const HOME = process.env.MONGOMAN_HOME ?? ROOT;
/** The built interface. */
export const PUBLIC = path.join(ROOT, 'public');
/** Saved connections, encrypted passwords and history. Never part of the project itself. */
export const DATA = path.join(HOME, 'data');
/**
 * It used to be called Backups. Windows takes both names for the same folder, so there only the name is changed.
 * Elsewhere they'd be two folders, so an old one stays in use, and schedules still find the files they made.
 */
export function backupsIn(home, platform = process.platform) {
  let names = [];
  try { names = fs.readdirSync(home); } catch { /* It isn't there yet. */ }
  const old = names.includes('Backups') && !names.includes('backups');
  if (old && platform !== 'win32') return path.join(home, 'Backups');
  if (old) try { fs.renameSync(path.join(home, 'Backups'), path.join(home, 'backups')); } catch { /* Something has it open. The old name works just as well. */ }
  return path.join(home, 'backups');
}
export const BACKUPS = backupsIn(HOME);
