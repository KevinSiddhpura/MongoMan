import { useId } from 'react';
import { cn } from 'cn';
import { pieces } from '@/lib/code';
import { Label } from '@/components/ui/label';
import { COLOUR } from './value';

/** A box to type JSON or a filter in. The coloured text lies exactly under the text box, whose own text can't be seen. */
export function Code({ label, hint, className, value, placeholder, ...props }) {
  const id = useId();
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id} className="text-base">{label}</Label>
      <div className={cn('code-box min-h-16 overflow-auto rounded-md border border-input transition-colors hover:border-foreground', className)}>
        <div>
          {/* The extra line break makes room for an empty last line. */}
          <pre aria-hidden="true">{value ? pieces(value).map(([kind, text], i) => <span key={i} className={COLOUR[kind]}>{text}</span>) : <span className="invisible">{placeholder}</span>}{'\n'}</pre>
          <textarea id={id} spellCheck={false} autoComplete="off" value={value} placeholder={placeholder} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
        </div>
      </div>
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}
