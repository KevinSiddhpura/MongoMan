import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

const SLOW = 700;
/** Takes back a question that's still being answered. It only shows up when that takes a while, so quick searches don't make it flicker. */
export function Stop({ onStop }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), SLOW); return () => clearTimeout(timer); }, []);
  return slow && <Button size="sm" variant="outline" onClick={onStop}>Stop</Button>;
}
