import { useId } from 'react';
import { Switch } from '@/components/ui/switch';

/** One line on the Settings page: what it is on the left, and what changes it on the right. */
export const Setting = ({ title, text, children }) => <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b py-3.5 last:border-b-0"><div className="max-w-2xl min-w-0 flex-1 basis-52">{title}{text && <p className="text-sm text-muted-foreground">{text}</p>}</div>{children}</div>;

/** The same for something that's on or off. */
export function SwitchSetting({ title, text, checked, onChange }) {
  const id = useId();
  return <Setting title={<label htmlFor={id} className="font-medium">{title}</label>} text={text && <span id={`${id}-about`}>{text}</span>}><Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={text ? `${id}-about` : undefined} /></Setting>;
}
