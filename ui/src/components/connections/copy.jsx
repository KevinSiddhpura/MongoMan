import { Copy, KeyRound } from 'lucide-react';
import { api, ask, get, showError, tell, useApp } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { MenuItems } from '@/components/common/right-click';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** The ways to copy a server's address, as items of a menu. `which` is a saved connection's `{ id }`, or the `{ side }` of one that isn't saved. */
export function copyItems(which, hasPassword) {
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
  if (!hasPassword || !get().canCopy) return [{ label: 'Copy address', Icon: Copy, run: bare }];
  return [{ label: 'Copy without password', hint: 'Safe to share', Icon: Copy, run: bare }, { label: 'Copy with password', hint: 'Ready to use. Cleared after a minute', Icon: KeyRound, run: full }];
}

/** A button for it, as a picture or in `words`. */
export function CopyAddress({ which, name, hasPassword, words }) {
  useApp(); // Whether the password can come along may only be known a moment later.
  const items = copyItems(which, hasPassword);
  const button = (props) => words ? <Button size="sm" variant="outline" aria-label={`Copy the address of ${name}`} {...props}>Copy address</Button> : <Button size="icon" variant="ghost" aria-label={`Copy the address of ${name}`} title="Copy address" {...props}><Copy aria-hidden="true" /></Button>;
  if (items.length === 1) return button({ onClick: () => items[0].run().catch(showError) });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button()}</DropdownMenuTrigger>
      <DropdownMenuContent align="end"><MenuItems items={items} /></DropdownMenuContent>
    </DropdownMenu>
  );
}
