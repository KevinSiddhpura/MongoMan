// What's new in each version. The same list is shown in the app and becomes the notes of the release on GitHub.
import fs from 'node:fs';
import path from 'node:path';

const MOST = 12;
const LONGEST = 300;

/** The versions this copy knows about, newest first. */
export const allNews = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../news.json'), 'utf8'));

/** One version as the notes of a release. */
export const toNotes = ({ items }) => `## What's new\n\n${items.map((t) => `- ${t}`).join('\n')}\n`;

/** The points in the notes of a release, as plain text. Whatever isn't a point, or has a link in it, is left out. */
export function fromNotes(notes) {
  if (typeof notes !== 'string') return [];
  return notes.slice(0, 20_000).split(/\r?\n/).map((l) => /^\s*[-*]\s+(.*\S)/.exec(l)?.[1]).filter((t) => t && !t.includes('://')).slice(0, MOST)
    .map((t) => t.replace(/\*\*|`/g, '')).map((t) => (t.length > LONGEST ? `${t.slice(0, LONGEST)}…` : t));
}
