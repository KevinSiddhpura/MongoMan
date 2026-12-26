import { csvCell } from '../files/export.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => (n == null ? '-' : Number(n).toLocaleString('en-US'));

/** A standalone page that can be saved, printed or attached to a ticket. */
export function reportHtml(state) {
  const r = state.verify?.report;
  const byNs = new Map((r?.results ?? []).map((x) => [x.ns, x]));
  const rows = state.items.map((it) => {
    const v = byNs.get(`${it.db}.${it.name}`);
    const verdict = !v ? 'Not verified' : v.problems.length ? `${v.problems.join('; ')}${v.hint ? `. ${v.hint}` : ''}` : 'Match';
    return `<tr><td>${esc(it.db)}.${esc(it.name)}</td><td>${esc(it.toDb)}.${esc(it.name)}</td><td class="n">${num(v ? v.sourceCount : it.total)}</td><td class="n">${num(v ? v.targetCount : it.copied)}</td><td>${esc(verdict)}</td></tr>`;
  }).join('');
  const verdict = !r ? 'This move has not been verified.' : r.ok
    ? (r.mode === 'full' ? 'Every document, index and setting matches.' : 'Counts, indexes, settings and a sample of up to 1,000 documents per collection match.')
    : r.results.some((x) => x.problems.length) ? 'Some differences were found. See the table.' : 'Some collections on the source were not copied. They are listed below the table.';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>MongoMan report</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:900px;margin:40px auto;padding:0 20px;color:#171717}h1{font-size:28px;font-weight:500}strong{font-weight:500}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px;border-bottom:1px solid #dededf;vertical-align:top;overflow-wrap:anywhere}.tag{padding:2px 8px;border-radius:4px;font-weight:500;print-color-adjust:exact}.from{color:#87531f;background:#f7efe6}.to{color:#1d5fd0;background:#eaf1fd}.n{text-align:right;font-variant-numeric:tabular-nums}</style>
<h1>Migration report</h1><p><strong>${esc(verdict)}</strong></p>
<p><span class="tag from">From</span> ${esc(state.source.label)} (MongoDB ${esc(state.source.version)}) <span class="tag to">To</span> ${esc(state.target.label)} (MongoDB ${esc(state.target.version)}).<br>
Started ${esc(new Date(state.createdAt).toLocaleString())}${state.finishedAt ? `, copy finished ${esc(new Date(state.finishedAt).toLocaleString())}` : ''}. Status: ${esc(state.status)}.</p>
<table><tr><th><span class="tag from">From</span></th><th><span class="tag to">To</span></th><th class="n">Source documents</th><th class="n">Target documents</th><th>Result</th></tr>${rows}</table>
${state.skipped.length ? `<p>Skipped because they already existed: ${esc(state.skipped.join(', '))}</p>` : ''}
${r?.notCopied.length ? `<p>On the source, but not copied: ${esc(r.notCopied.join(', '))}</p>` : ''}
${r?.leftOut?.length ? `<p>Left out of this move: ${esc(r.leftOut.join(', '))}</p>` : ''}
<p>Database users, roles and sharding settings are not part of a move. MongoMan copies users and roles separately.</p></html>`;
}

const rowsOf = (state) => {
  const byNs = new Map((state.verify?.report?.results ?? []).map((x) => [x.ns, x]));
  return state.items.map((it) => {
    const v = byNs.get(`${it.db}.${it.name}`);
    return { from: `${it.db}.${it.name}`, to: `${it.toDb}.${it.name}`, sourceDocuments: v ? v.sourceCount : it.total, targetDocuments: v ? v.targetCount : it.copied, verified: Boolean(v), match: v ? !v.problems.length : null, problems: v?.problems ?? [] };
  });
};

export const reportCsv = (state) => `\ufeff${[['From', 'To', 'Source documents', 'Target documents', 'Result'],
  ...rowsOf(state).map((r) => [r.from, r.to, r.sourceDocuments, r.targetDocuments, r.verified ? (r.match ? 'Match' : r.problems.join('; ')) : 'Not verified']),
  ...(state.verify?.report?.notCopied ?? []).map((ns) => [ns, '', '', '', 'Not copied'])]
  .map((row) => row.map((v) => csvCell(typeof v === 'number' ? String(v) : v)).join(',')).join('\r\n')}\r\n`;

export const reportJson = (state) => JSON.stringify({
  status: state.status, startedAt: new Date(state.createdAt).toISOString(), finishedAt: state.finishedAt ? new Date(state.finishedAt).toISOString() : null,
  source: { address: state.source.label, version: state.source.version }, target: { address: state.target.label, version: state.target.version },
  verification: state.verify?.report ? { mode: state.verify.report.mode, ok: state.verify.report.ok, notCopied: state.verify.report.notCopied } : null, collections: rowsOf(state), skipped: state.skipped,
}, null, 2);
