// Prints what's new in this version, for its release on GitHub.
import fs from 'node:fs';
import path from 'node:path';
import { allNews, toNotes } from '../src/update/news.js';

const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'));
const news = allNews().find((n) => n.version === version);
if (!news) { console.error(`src/news.json says nothing about version ${version}.`); process.exit(1); }
process.stdout.write(toNotes(news));
