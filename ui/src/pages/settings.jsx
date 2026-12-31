import { useState } from 'react';
import { change, chime, DEFAULTS, PRESETS, useSettings } from '@/lib/settings';
import { say, useApp } from '@/lib/store';
import { Bar, Intro, Panes, Screen, Section, Segments } from '@/components/common/bits';
import { Setting, SwitchSetting } from '@/components/common/setting';
import { StartUp, Updates } from '@/components/common/update';
import { Button } from '@/components/ui/button';

const TABS = [['look', 'Seeing and reading'], ['move', 'Moving and hearing'], ['app', 'Updates and starting']];
function Toggle({ name, on, off, onTurnOn, ...props }) {
  const settings = useSettings();
  return <SwitchSetting {...props} checked={settings[name] === on} onChange={(v) => { change({ [name]: v ? on : off }); if (v) onTurnOn?.(); }} />;
}
function Pick({ name, title, text, options }) {
  const settings = useSettings();
  return <Setting title={<p className="font-medium">{title}</p>} text={text}><Segments label={title} value={String(settings[name])} onChange={(v) => change({ [name]: typeof DEFAULTS[name] === 'number' ? Number(v) : v })} options={options} /></Setting>;
}

export function SettingsPage() {
  const [tab, setTab] = useState('look');
  const { desktop } = useApp();
  return (
    <Screen>
      <Intro title={<>Your <span className="text-to">settings</span></>} art="settings" action={<Segments label="What to change" value={tab} onChange={setTab} options={TABS} />}>Changes apply straight away, and are remembered {desktop ? 'on this computer' : 'in this browser'}.</Intro>
      {tab === 'look' && <Panes cols="1fr 1fr">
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
      </Panes>}
      {tab === 'move' && <Panes cols="1fr 1fr">
      <Section title="Moving and pressing" className="gap-0 py-2">
        <Pick name="motion" title="Movement" text="Reduced turns off animations and the drifting pixels on Home." options={[['system', 'Match device'], ['full', 'Full'], ['reduced', 'Reduced']]} />
        <Toggle name="targets" on="large" off="normal" title="Bigger buttons and fields" />
      </Section>
      <Section title="Hearing and screen readers" className="gap-0 py-2">
        <Toggle name="sound" on="on" off="off" title="Play a sound when something finishes" onTurnOn={() => chime()} />
        <Pick name="announce" title="Read out progress" text="For screen readers. Finished and failed work is always read out." options={[['0', 'Off'], ['25', 'Every 25%'], ['10', 'Every 10%']]} />
      </Section>
      </Panes>}
      {tab === 'app' && <Panes cols="1fr 1fr"><Updates /><StartUp /></Panes>}
      {tab !== 'app' && <Bar><span className="mr-1 font-medium">Quick set-ups</span>{Object.entries(PRESETS).map(([name, patch]) => <Button key={name} size="sm" variant="outline" onClick={() => { change(patch); say(`${name} is on`); }}>{name}</Button>)}<Button variant="link" className="ml-auto" onClick={() => { change(DEFAULTS); say('All display options are back to normal'); }}>Reset display options</Button></Bar>}
    </Screen>
  );
}
