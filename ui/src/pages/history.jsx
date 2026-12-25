import { useEffect, useState } from 'react';
import { api, ask, get, goStep, resume, set, useApp } from '@/lib/store';
import { plural } from '@/lib/format';
import { Act, ErrorNote, Intro, Panes, ReportLinks, Row, Screen, Section } from '@/components/common/bits';
import { Button } from '@/components/ui/button';

export async function openPast(id) {
  if (get().job) { await api('close', {}); set({ job: null }); }
  if (get().source && get().target) return resume(id);
  set({ resumeId: id });
  return goStep('connect');
}
const STAGES = [['Connect', 'Pick the server your data is on, and the one it should go to.'], ['Check', 'See problems before anything is copied, and how to fix them.'], ['Choose', 'Take everything, or only some databases and collections.'], ['Copy', 'Pause and resume whenever you like, or stay in sync while your app keeps running.'], ['Verify', 'Compare both sides and download a report.']];
const NAMES = { copied: 'Finished', failed: 'Stopped with an error', paused: 'Paused' };

export function History() {
  const { job } = useApp();
  const [jobs, setJobs] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api('jobs').then(setJobs, setError);
  useEffect(() => { load(); }, []);
  const remove = (j) => ask('Remove this from the list?', 'A paused move can\'t be resumed after this. Your databases aren\'t touched.', 'Remove', async () => { await api('jobs/delete', { id: j.id }); if (get().job?.id === j.id) set({ job: null, step: 'connect' }); await load(); }, true);
  return (
    <Screen>
      <Intro title={<>Past <span className="text-to">moves</span></>} art="move">Resume a paused move, or download its report again.</Intro>
      <Panes><Section title="Moves" meta={jobs && plural(jobs.length, 'move')} className="p-0 px-0 gap-0">
        {error && <div className="p-5 px-6"><ErrorNote error={error} /></div>}
        {jobs?.length === 0 && <>
          <div className="grid justify-items-start gap-4 border-b py-5 px-6"><p>You haven't moved anything yet. This is how it works, and every move you start is kept here with its report.</p><Button onClick={() => goStep('connect')}>Start a move</Button></div>
          <ol className="cells border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 14rem), 1fr))' }}>{STAGES.map(([t, d], i) => <li key={t} className="grid content-start gap-2 bg-background py-5 px-6"><span aria-hidden="true" className="caps grid size-9 place-items-center rounded-md bg-to text-on-badge">{i + 1}</span><h3 className="display text-2xl">{t}</h3><p className="text-muted-foreground">{d}</p></li>)}</ol>
        </>}
        <ul>{jobs?.map((j) => (
          <li key={j.id} className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b py-3.5 px-6">
            <div><h3 className="font-semibold break-words">{j.source} to {j.target}</h3>
              <p className="text-sm text-muted-foreground">{new Date(j.createdAt).toLocaleString()}. {plural(j.collections, 'collection')}, {plural(j.documents, 'document')}. {j.id === job?.id ? 'Open now' : NAMES[j.status] ?? j.status}{j.verified === true ? ', verified' : j.verified === false ? ', differences found' : ''}.</p></div>
            <Row>{j.canResume && j.id !== job?.id && <Act onAct={() => openPast(j.id)} onError={setError}>Resume</Act>}<ReportLinks id={j.id} /><Button variant="link" onClick={() => remove(j)}>Remove</Button></Row>
          </li>))}</ul>
      </Section></Panes>
    </Screen>
  );
}
