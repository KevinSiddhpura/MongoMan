import fs from 'node:fs';

/** Reads a list kept as JSON. A damaged file is set aside, in case it can be repaired by hand. */
export function readList(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  try { const list = JSON.parse(text); if (Array.isArray(list)) return list; } catch { /* handled below */ }
  fs.renameSync(file, `${file}.damaged`);
  return [];
}

/** Written next to it first, so a crash can't leave half a file. Only this user may read it. */
export function replaceFile(file, text) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, text, { mode: 0o600, flush: true });
  // Antivirus can briefly lock files on Windows, so a failed rename gets a few more tries.
  for (let i = 0; ; i++) {
    try { fs.renameSync(temp, file); return; } catch (err) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}
export const writeList = (file, list) => replaceFile(file, JSON.stringify(list, null, 2));
