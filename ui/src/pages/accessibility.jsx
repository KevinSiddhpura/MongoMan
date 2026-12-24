import { useId } from 'react';
import { change, chime, DEFAULTS, PRESETS, useSettings } from '@/lib/settings';
import { say, useApp } from '@/lib/store';
import { Bar, Intro, Row, Section, useWide } from '@/components/common/bits';
import { Segments } from '@/components/connections/server';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

const Line = ({ title, text, children }) => <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b py-5 last:border-b-0"><div className="max-w-md">{title}{text && <p className="text-sm text-muted-foreground">{text}</p>}</div>{children}</div>;
function Toggle({ name, on, off, title, text, onTurnOn }) {
  const id = useId();
  const settings = useSettings();
  return <Line title={<label htmlFor={id} className="font-medium">{title}</label>} text={text}><Switch id={id} checked={settings[name] === on} onCheckedChange={(v) => { change({ [name]: v ? on : off }); if (v) onTurnOn?.(); }} /></Line>;
}
function Pick({ name, title, text, options }) {
  const settings = useSettings();
  return <Line title={<p className="font-medium">{title}</p>} text={text}><Segments label={title} value={String(settings[name])} onChange={(v) => change({ [name]: typeof DEFAULTS[name] === 'number' ? Number(v) : v })} options={options} /></Line>;
}

export function AccessibilityPage() {
  const roomy = useWide(100);
  const { desktop } = useApp();
  return (
    <>
      <Intro title={<>Make it <span className="text-to">comfortable</span></>} art="accessibility">Changes apply straight away, and are remembered {desktop ? 'on this computer' : 'in this browser'}.</Intro>
      <Section title="Quick set-ups">
        <Row>{Object.entries(PRESETS).map(([name, patch]) => <Button key={name} variant="outline" onClick={() => { change(patch); say(`${name} is on`); }}>{name}</Button>)}</Row>
        <p className="text-sm text-muted-foreground">Each one changes a few of the options below. You can combine them.</p>
      </Section>
      <div className={roomy ? 'cells border-y [&>section]:bg-background' : ''} style={roomy ? { gridTemplateColumns: '1fr 1fr' } : undefined}>
      <Section title="Seeing" className="gap-0 py-2">
        <Pick name="theme" title="Colours" options={[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]} />
        <Pick name="text" title="Text size" options={[['100', '100%'], ['115', '115%'], ['130', '130%'], ['150', '150%'], ['175', '175%']]} />
        <Pick name="contrast" title="Contrast" text="High contrast uses pure black and white, with solid outlines." options={[['system', 'Match device'], ['normal', 'Standard'], ['high', 'High']]} />
        <Toggle name="links" on="underline" off="plain" title="Underline links" />
      </Section>
      <Section title="Reading" className="gap-0 py-2">
        <Toggle name="font" on="readable" off="standard" title="Easy-to-read font" text="Atkinson Hyperlegible, made by the Braille Institute so similar letters look different." />
        <Toggle name="caps" on="off" off="on" title="No capital-letter labels" text="Shows buttons and labels in normal writing." />
        <Toggle name="spacing" on="wide" off="normal" title="More space between letters and lines" />
      </Section>
      <Section title="Moving and pressing" className="gap-0 py-2">
        <Pick name="motion" title="Movement" text="Reduced turns off animations and the drifting pixels." options={[['system', 'Match device'], ['full', 'Full'], ['reduced', 'Reduced']]} />
        <Toggle name="targets" on="large" off="normal" title="Bigger buttons and fields" />
      </Section>
      <Section title="Hearing and screen readers" className="gap-0 py-2">
        <Toggle name="sound" on="on" off="off" title="Play a sound when something finishes" onTurnOn={() => chime()} />
        <Pick name="announce" title="Read out progress" text="For screen readers. Finished and failed work is always read out." options={[['0', 'Off'], ['25', 'Every 25%'], ['10', 'Every 10%']]} />
      </Section>
      </div>
      <Bar><Button variant="outline" onClick={() => { change(DEFAULTS); say('All options are back to normal'); }}>Reset everything</Button></Bar>
    </>
  );
}
