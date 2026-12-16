"use client"

import * as React from "react"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, ChevronsUpDownIcon } from "lucide-react"
import { cn } from "@/lib/utils"

type SelectProps = Omit<SelectPrimitive.Root.Props<string>, "onValueChange" | "items" | "value" | "defaultValue"> & {
  value?: string | null
  defaultValue?: string
  onValueChange?: (value: string) => void
}

/** Labels for `Select.Value`, read from the `SelectItem`s so the trigger shows text, not the raw value. */
function collectItems(children: React.ReactNode, items: Record<string, React.ReactNode> = {}) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<{ value?: string; children?: React.ReactNode }>(child)) return
    if (child.type === SelectItem && child.props.value != null) items[child.props.value] = child.props.children
    else collectItems(child.props.children, items)
  })
  return items
}

function Select(allProps: SelectProps) {
  const { children, onValueChange, value, ...props } = allProps
  const items = React.useMemo(() => collectItems(children), [children])
  // Base UI treats `undefined` as uncontrolled; callers pass `undefined` for "nothing selected".
  const controlled = "value" in allProps
  return (
    <SelectPrimitive.Root<string>
      data-slot="select"
      items={items}
      {...(controlled ? { value: value ?? null } : {})}
      onValueChange={(next) => { if (next != null) onValueChange?.(next) }}
      {...props}
    >
      {children}
    </SelectPrimitive.Root>
  )
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props & { className?: string }) {
  return <SelectPrimitive.Group data-slot="select-group" className={cn("scroll-my-1 p-1", className)} {...props} />
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props & { className?: string }) {
  return <SelectPrimitive.Value data-slot="select-value" className={cn("truncate data-placeholder:text-muted-foreground", className)} {...props} />
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & { size?: "sm" | "default"; className?: string }) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "control-field press flex w-fit min-w-0 items-center justify-between gap-1.5 rounded-lg border border-border-strong bg-panel py-2 pr-2 pl-2.5 text-left text-sm whitespace-nowrap outline-none select-none hover:border-[color-mix(in_oklab,var(--border-strong),var(--foreground)_15%)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive data-[size=default]:h-9 data-[size=sm]:h-8 data-[size=sm]:rounded-[9px] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon className="text-muted-foreground">
        <ChevronsUpDownIcon className="size-3.5" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  position = "item-aligned",
  align = "start",
  ...props
}: SelectPrimitive.Popup.Props & { className?: string; position?: "item-aligned" | "popper"; align?: "start" | "center" | "end" }) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        className="z-50 outline-none"
        sideOffset={6}
        align={align}
        alignItemWithTrigger={position === "item-aligned"}
      >
        <SelectPrimitive.ScrollUpArrow className="top-0 z-10 flex h-6 w-full cursor-default items-center justify-center rounded-t-xl bg-popover text-muted-foreground">
          <ChevronUpIcon className="size-4" />
        </SelectPrimitive.ScrollUpArrow>
        <SelectPrimitive.Popup
          data-slot="select-content"
          className={cn(
            "popover floating-surface relative max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto overscroll-contain rounded-xl bg-popover p-1 text-popover-foreground outline-none data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)]",
            className
          )}
          {...props}
        >
          <SelectPrimitive.List>{children}</SelectPrimitive.List>
        </SelectPrimitive.Popup>
        <SelectPrimitive.ScrollDownArrow className="bottom-0 z-10 flex h-6 w-full cursor-default items-center justify-center rounded-b-xl bg-popover text-muted-foreground">
          <ChevronDownIcon className="size-4" />
        </SelectPrimitive.ScrollDownArrow>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props & { className?: string }) {
  return <SelectPrimitive.GroupLabel data-slot="select-label" className={cn("px-2 py-1 text-xs text-muted-foreground", className)} {...props} />
}

function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props & { className?: string }) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex min-h-9 w-full cursor-default items-center gap-1.5 rounded-lg py-1.5 pr-8 pl-2.5 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-hover [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="flex min-w-0 flex-1 items-center gap-2">{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2.5 flex size-4 items-center justify-center text-primary">
        <CheckIcon />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props & { className?: string }) {
  return <SelectPrimitive.Separator data-slot="select-separator" className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)} {...props} />
}

export { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue }
