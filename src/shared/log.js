import fs from 'node:fs';

const two = (n) => String(n).padStart(2, '0');
// Names come from the database, so anything that could control the terminal is taken out.
const plain = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim();

/**
 * Prints one line at a time without making the app wait. Clicking inside a Windows console holds up
 * whatever writes to it, and that must not hold up a move as well.
 */
export function createLog({ write = (text, done) => fs.write(1, text, done), keep = 1000 } = {}) {
  let waiting = [];
  let missed = 0;
  let writing = false;
  let idle = [];
  const next = () => {
    if (!waiting.length) { writing = false; for (const done of idle) done(); idle = []; return; }
    writing = true;
    const text = waiting.join('') + (missed ? `  (${missed} more lines weren't shown)\n` : '');
    waiting = []; missed = 0;
    write(text, next);
  };
  const log = (message, { bad = false } = {}) => {
    const now = new Date();
    if (waiting.length >= keep) { missed++; return; }
    waiting.push(`  ${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}  ${bad ? 'PROBLEM  ' : ''}${plain(message)}\n`);
    if (!writing) next();
  };
  /** Wait for the last lines before closing, but never for long. */
  log.flush = (ms = 1000) => (writing ? new Promise((done) => { idle.push(done); setTimeout(done, ms).unref(); }) : Promise.resolve());
  return log;
}

const amount = (bytes) => { const units = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (bytes >= 1000 && i < 4) { bytes /= 1000; i++; } return `${i && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)} ${units[i]}`; };
const count = (n, one) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`;
const DONE = new Set(['copied', 'indexed', 'done']);

/** Reports collections as they finish, and how far the work is while one takes long. Call the result to report right away. */
export function follow(log, rows, { verb, active = () => true, every = 10_000 }) {
  const told = new Set(rows().filter((r) => DONE.has(r.phase)).map((r) => r.ns));
  let last = Date.now();
  const look = () => {
    const all = rows();
    for (const r of all) {
      if (told.has(r.ns) || !(DONE.has(r.phase) || ['failed', 'skipped'].includes(r.phase))) continue;
      told.add(r.ns);
      last = Date.now();
      if (r.phase === 'failed') log(`${r.ns} failed${r.error ? `: ${r.error}` : ''}`, { bad: true });
      else if (r.phase === 'skipped') log(`Skipped ${r.ns}${r.note ? `. ${r.note}` : ''}`);
      else log(`${verb} ${r.ns}${r.view ? ' (view)' : `, ${count(r.done, 'document')}`}${r.note ? `. ${r.note}` : ''}`);
    }
    if (Date.now() - last < every || !active()) return;
    last = Date.now();
    const total = all.reduce((n, r) => n + (r.total ?? 0), 0);
    const done = all.reduce((n, r) => n + r.done, 0);
    log(`Still working: ${count(done, 'document')}${total ? ` of about ${total.toLocaleString('en')}` : ''}, ${told.size} of ${count(all.length, 'collection')} finished`);
  };
  const timer = setInterval(look, 500).unref();
  look.stop = () => { look(); clearInterval(timer); };
  return look;
}

export { amount, count };
