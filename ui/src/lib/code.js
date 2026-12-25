/** Text in a code box is split up to give it colours. Longer than this, that would make typing slow. */
const MOST = 100_000;
const PART = /("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|([A-Za-z_$][\w$.]*)|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|(\s+)|([\s\S])/g;
/** What the text inside one of these stands for. */
const INSIDE = { $oid: 'id', ObjectId: 'id', $date: 'date', ISODate: 'date', Date: 'date', $numberInt: 'number', $numberLong: 'number', $numberDouble: 'number', $numberDecimal: 'number', NumberLong: 'number', NumberDecimal: 'number' };

/** [kind, text] for each piece of JSON or a MongoDB filter. The kinds are those of values, and also name and mark. Together, the pieces are always exactly the text. */
export function pieces(text) {
  if (text.length > MOST) return [['plain', text]];
  const out = [];
  const add = (kind, s) => { if (out.at(-1)?.[0] === kind) out.at(-1)[1] += s; else out.push([kind, s]); };
  let inside = null;
  for (const m of text.matchAll(PART)) {
    const [all, quoted, word, number, space] = m;
    const next = () => text.slice(m.index + all.length).match(/^\s*(.)/)?.[1];
    if (space) add(out.at(-1)?.[0] ?? 'mark', all);
    else if (quoted || word) {
      const name = quoted ? quoted.slice(1, -1) : word;
      if (next() === ':') { add('name', all); inside = INSIDE[name] ?? null; }
      else if (quoted) add(inside ?? 'text', all);
      else if (word === 'true' || word === 'false') add('flag', all);
      else if (word === 'null' || word === 'undefined') add('empty', all);
      else { add('name', all); inside = INSIDE[name] ?? null; }
    } else if (number) add(inside ?? 'number', all);
    else { add('mark', all); if (all === ',' || all === '}' || all === ')') inside = null; }
  }
  return out;
}
