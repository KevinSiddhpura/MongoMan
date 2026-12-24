// Where things are on this computer. Everything is inside the MongoMan folder.
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..');
/** The built interface. */
export const PUBLIC = path.join(ROOT, 'public');
/** Saved connections, encrypted passwords and history. Never part of the project itself. */
export const DATA = path.join(ROOT, 'data');
export const BACKUPS = path.join(ROOT, 'Backups');
