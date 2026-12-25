import { useEffect, useState } from 'react';
import { api, ask, tell } from '@/lib/store';
import { num, plural } from '@/lib/format';
import { Act, Choices, ErrorNote, Note, Row } from '@/components/common/bits';
import { Waiting } from '@/components/common/pixels';
import { Button } from '@/components/ui/button';
import { Code } from './code';

const EXAMPLE = '{ $jsonSchema: { required: ["name"], properties: { name: { bsonType: "string" } } } }';
const LEVELS = [{ value: 'strict', title: 'Every document that\'s saved', text: 'New ones, and old ones when they change.' }, { value: 'moderate', title: 'Not old ones that already break them', text: 'They can still be changed. Everything else has to follow the rules.' }];
const ACTIONS = [{ value: 'error', title: 'Refuse the document', text: 'Whoever saves it gets an error.' }, { value: 'warn', title: 'Save it anyway', text: 'MongoDB only writes a line in its own log.' }];
/** Newer servers have a third answer. It's only offered where it's already in use. */
const BOTH = { value: 'errorAndLog', title: 'Refuse it, and log it', text: 'The error is also written in MongoDB\'s log.' };

/** What a collection asks of its documents. */
export function Rules({ where, canChange, unlocked }) {
  const [was, setWas] = useState(null);
  const [now, setNow] = useState(null);
  const [checked, setChecked] = useState(null);
  const [error, setError] = useState(null);
  const change = canChange && unlocked;
  const start = (rules) => { setWas(rules); setNow(rules); setChecked(null); };
  useEffect(() => { let live = true; api('explore/rules', where).then((r) => live && start(r), (e) => live && setError(e)); return () => { live = false; }; }, []);
  if (!now) return <div className="px-5 py-5">{error ? <ErrorNote error={error} /> : <Waiting>Reading the rules…</Waiting>}</div>;
  const edit = (patch) => { setNow({ ...now, ...patch }); if ('text' in patch) setChecked(null); };
  const same = JSON.stringify(now) === JSON.stringify(was);
  const empty = !now.text.trim();
  const check = async () => { setError(null); const r = await api('explore/rules/check', { ...where, text: now.text }); setChecked(r); return r; };
  const save = async (rules) => { setError(null); start(await api('explore/rules/save', { ...where, ...rules, was })); tell(rules.text.trim() ? 'Rules saved' : 'Rules removed'); };
  const saveSafely = async () => {
    const { count } = empty ? { count: 0 } : await check();
    if (count === 0 || now.action === 'warn') return save(now);
    return ask('Some documents already break these rules', `${count == null ? 'Many documents' : plural(count, 'document')} in ${where.name} ${count === 1 ? 'doesn\'t' : 'don\'t'} follow them. They stay as they are, but ${now.level === 'strict' ? 'your app gets an error when it changes one without fixing it' : 'new documents have to follow the rules'}.`, 'Save the rules', () => save(now));
  };
  return (
    <div className="grid gap-6 px-5 py-5">
      <p className="max-w-[70ch] text-muted-foreground">Rules decide what a document must look like before MongoDB saves it, such as which fields it needs and what they hold. Documents that are already there are never changed by them.</p>
      {!was.text && !change && <Note title="This collection has no rules" detail="Any document can be saved in it." />}
      {(was.text || change) && <Code label="The rules" className="max-h-[55vh] min-h-60 resize-y" readOnly={!change} value={now.text} placeholder={EXAMPLE} onChange={(e) => edit({ text: e.target.value })} hint={change ? 'A JSON schema, or a filter that every document has to match. Leave it empty for no rules.' : undefined} />}
      {checked && (checked.count === 0 ? <Note kind="good" title={empty ? 'Without rules, every document is fine' : 'Every document follows these rules'} />
        : <Note kind="warn" title={checked.count == null ? 'Some documents break these rules' : `${plural(checked.count, 'document')} ${checked.count === 1 ? 'breaks' : 'break'} these rules`} detail={checked.count == null ? 'There are too many documents to count them quickly.' : undefined}><p className="break-all">{checked.examples.length < checked.count || checked.count == null ? `The first ${num(checked.examples.length)}: ` : ''}{checked.examples.map((x) => x.text.replace(/\s+/g, ' ')).join(', ')}</p></Note>)}
      <Row>
        {(was.text || change) && <Act variant="outline" busy="Checking…" onError={setError} onAct={check}>Check the documents here</Act>}
        {change && <Act variant="outline" busy="Reading some documents…" onError={setError} onAct={async () => {
          setError(null);
          const { text, sampled } = await api('explore/rules/suggest', where);
          const use = () => { edit({ text }); tell(`Written from ${plural(sampled, 'document')}`); };
          if (empty) use(); else ask('Replace what\'s written here?', 'New rules are written from your documents. Nothing is saved until you press Save.', 'Replace it', use);
        }}>Write rules from my documents</Act>}
      </Row>
      {change && <>
        <div className="grid gap-6 min-[1500px]:grid-cols-2">
          <Choices label="Which documents have to follow them?" value={now.level} onChange={(level) => edit({ level })} options={LEVELS} />
          <Choices label="What happens to one that doesn't?" value={now.action} onChange={(action) => edit({ action })} options={was.action === BOTH.value ? [...ACTIONS, BOTH] : ACTIONS} />
        </div>
      </>}
      <ErrorNote error={error} />
      {change && <Row><Act disabled={same} busy="Saving…" onError={setError} onAct={saveSafely}>Save the rules</Act>{!same && <Button variant="outline" onClick={() => { setError(null); start(was); }}>Undo what I typed</Button>}
        {was.text && <Button variant="link" onClick={() => ask('Remove the rules?', `Any document can be saved in ${where.name} then.`, 'Remove', () => save({ text: '', level: 'strict', action: 'error' }), true)}>Remove the rules</Button>}</Row>}
      {canChange && !unlocked && <p className="text-sm text-muted-foreground">To change the rules, turn on "Allow changes" at the top.</p>}
    </div>
  );
}
