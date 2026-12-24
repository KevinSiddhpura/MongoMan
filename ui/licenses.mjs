// The built interface contains other people's fonts and code, so their licences are shipped with it.
import fs from 'node:fs';
import path from 'node:path';

const { packages } = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const parts = [];
for (const [dir, info] of Object.entries(packages)) {
  if (!dir || info.dev || info.optional || !fs.existsSync(dir)) continue;
  const file = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  parts.push(`${dir.replace(/^.*node_modules\//, '')} ${info.version} (${info.license})\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : 'No licence file in the package.'}`);
}
fs.writeFileSync('public/licenses.txt', `${parts.join(`\n\n${'-'.repeat(72)}\n\n`).replaceAll('\r\n', '\n')}\n`);
