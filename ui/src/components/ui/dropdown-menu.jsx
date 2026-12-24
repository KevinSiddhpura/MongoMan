import { DropdownMenu as Menu } from 'radix-ui';
import { Check } from 'lucide-react';
import { cn } from 'cn';

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;
export const DropdownMenuGroup = Menu.Group;
export function DropdownMenuContent({ className, ...props }) {
  return <Menu.Portal><Menu.Content sideOffset={6} align="start" collisionPadding={12} className={cn('z-50 max-h-(--radix-dropdown-menu-content-available-height) w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border border-input bg-popover p-1.5 text-popover-foreground shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0', className)} {...props} /></Menu.Portal>;
}
const item = 'flex min-h-10 cursor-default items-center gap-3 rounded-md px-3 py-2 outline-hidden select-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0';
export const DropdownMenuItem = ({ className, ...props }) => <Menu.Item className={cn(item, className)} {...props} />;
export const DropdownMenuCheckboxItem = ({ className, children, ...props }) => <Menu.CheckboxItem className={cn(item, className)} {...props}>{children}<Menu.ItemIndicator className="ml-auto"><Check aria-hidden="true" /></Menu.ItemIndicator></Menu.CheckboxItem>;
export const DropdownMenuLabel = ({ className, ...props }) => <Menu.Label className={cn('px-3 pt-2 pb-1 text-sm text-muted-foreground', className)} {...props} />;
export const DropdownMenuSeparator = ({ className, ...props }) => <Menu.Separator className={cn('-mx-1.5 my-1.5 h-px bg-border', className)} {...props} />;
