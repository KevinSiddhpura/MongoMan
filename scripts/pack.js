// Packs the app the way a release needs it: everything somebody needs to run it, and nothing else.
// Run "npm ci --omit=dev" first, so node_modules only holds what the app uses.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pack } from '../src/update/archive.js';
import { PARTS } from '../src/update/install.js';
import { allNews } from '../src/update/news.js';

const root = path.join(import.meta.dirname, '..');
function* walk(name) {
  const place = path.join(root, name);
  const about = fs.lstatSync(place);
  if (about.isFile()) yield { name, mode: name === 'linux.command' ? 0o755 : 0o644, body: fs.readFileSync(place) };
  else if (about.isDirectory() && name !== 'node_modules/.bin') for (const inside of fs.readdirSync(place).sort()) yield* walk(`${name}/${inside}`);
}
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = process.env.GITHUB_REF_NAME;
if (tag?.startsWith('v') && tag !== `v${version}`) { console.error(`The tag is ${tag}, but package.json says ${version}. They have to be the same.`); process.exit(1); }
if (!allNews().some((n) => n.version === version)) { console.error(`Write what's new in version ${version} in src/news.json first.`); process.exit(1); }
const missing = PARTS.filter((name) => !fs.existsSync(path.join(root, name)));
if (missing.length) { console.error(`These are missing: ${missing.join(', ')}`); process.exit(1); }

const folder = path.resolve(process.argv[2] ?? path.join(root, 'release'));
fs.mkdirSync(folder, { recursive: true });
const packed = pack(PARTS.flatMap((name) => [...walk(name)]));
const file = path.join(folder, `MongoMan-${version}.tar.gz`);
fs.writeFileSync(file, packed);
console.log(`${file}\n${(packed.length / 1e6).toFixed(1)} MB, sha256 ${createHash('sha256').update(packed).digest('hex')}`);
