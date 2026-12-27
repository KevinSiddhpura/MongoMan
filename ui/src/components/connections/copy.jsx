import { Copy, KeyRound } from 'lucide-react';
import { api, ask, showError, tell, useApp } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** Copies a server's address. `which` is a saved connection's `{ id }`, or the `{ side }` of one that isn't saved. */
export function CopyAddress({ which, name, hasPassword }) {
  const { canCopy } = useApp();
  const bare = async () => {
    const { address } = await api('connections/address', which);
    try { await navigator.clipboard.writeText(address); } catch { throw { title: 'The browser didn\'t allow copying' }; }
    tell(address.includes('<password>') ? 'Address copied, without the password' : 'Address copied');
  };
  // The app puts this one on the clipboard itself, so the password never comes to the page.
  const full = async () => {
    try {
      const { seconds } = await api('connections/copy', which);
      tell(`Address copied. It contains your password, and is cleared in ${seconds} seconds`);
    } catch (e) { ask(e.title, e.detail ?? '', 'Copy without password', bare, false, e.fix); }
  };
  const button = (props) => <Button size="icon" variant="ghost" aria-label={`Copy the address of ${name}`} title="Copy address" {...props}><Copy aria-hidden="true" /></Button>;
  if (!hasPassword || !canCopy) return button({ onClick: () => bare().catch(showError) });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button()}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => bare().catch(showError)}><Copy aria-hidden="true" /><span>Copy without password<span className="block text-sm text-muted-foreground">Safe to share</span></span></DropdownMenuItem>
        <DropdownMenuItem onSelect={full}><KeyRound aria-hidden="true" /><span>Copy with password<span className="block text-sm text-muted-foreground">Ready to use. Cleared after a minute</span></span></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
