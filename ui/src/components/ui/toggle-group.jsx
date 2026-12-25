import { cn } from "cn"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

function ToggleGroup({
  className,
  ...props
}) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn("flex w-fit flex-wrap items-center rounded-md", className)}
      {...props}
    />
  )
}

function ToggleGroupItem({
  className,
  ...props
}) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(
        "-ml-px inline-flex min-h-[calc(var(--control)-.5rem)] shrink-0 items-center justify-center gap-2 border border-input bg-transparent px-4 py-1 caps whitespace-nowrap transition-colors first:ml-0 first:rounded-l-md last:rounded-r-md hover:bg-accent hover:text-accent-foreground focus:z-10 focus-visible:z-10 disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground",
        className
      )}
      {...props}
    />
  )
}

export { ToggleGroup, ToggleGroupItem }
