"use client"

import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { renderChild } from "./slot"

type WithAsChild<T> = Omit<T, "render"> & { asChild?: boolean; children?: React.ReactNode }
type Placement = { side?: "top" | "bottom" | "left" | "right"; align?: "start" | "center" | "end"; sideOffset?: number; className?: string }

const itemClass =
  "group/dropdown-menu-item relative flex min-h-9 cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:opacity-50 data-inset:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground"
const popupClass = "popover floating-surface max-h-(--available-height) min-w-40 overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl bg-popover p-1 text-popover-foreground outline-none"

function DropdownMenu(props: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

const DropdownMenuPortal = MenuPrimitive.Portal

function DropdownMenuTrigger({ asChild, children, ...props }: WithAsChild<MenuPrimitive.Trigger.Props>) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} {...renderChild(asChild, children)} />
}

function DropdownMenuContent({ className, align = "start", side = "bottom", sideOffset = 6, ...props }: Omit<MenuPrimitive.Popup.Props, "className"> & Placement) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner className="z-50 outline-none" side={side} align={align} sideOffset={sideOffset} collisionPadding={8}>
        <MenuPrimitive.Popup data-slot="dropdown-menu-content" className={cn(popupClass, className)} {...props} />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function DropdownMenuGroup(props: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

type ItemProps = Omit<MenuPrimitive.Item.Props, "className" | "render"> & {
  className?: string
  inset?: boolean
  variant?: "default" | "destructive"
  asChild?: boolean
  /** Radix-compatible alias for `onClick`. */
  onSelect?: (event: Event) => void
}

function DropdownMenuItem({ className, inset, variant = "default", asChild, children, onSelect, onClick, ...props }: ItemProps) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset || undefined}
      data-variant={variant}
      className={cn(itemClass, "data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:bg-destructive-subtle data-[variant=destructive]:*:[svg]:text-destructive!", className)}
      onClick={(event) => { onClick?.(event); onSelect?.(event.nativeEvent) }}
      {...props}
      {...renderChild(asChild, children)}
    />
  )
}

function Indicator({ children }: { children: React.ReactNode }) {
  return <span className="pointer-events-none absolute right-2.5 flex items-center justify-center text-primary">{children}</span>
}

function DropdownMenuCheckboxItem({ className, children, inset, onSelect, ...props }: Omit<MenuPrimitive.CheckboxItem.Props, "className"> & { className?: string; inset?: boolean; onSelect?: (event: Event) => void }) {
  void onSelect // checkbox items stay open on click in Base UI; Radix callers used onSelect only to prevent closing.
  return (
    <MenuPrimitive.CheckboxItem data-slot="dropdown-menu-checkbox-item" data-inset={inset || undefined} className={cn(itemClass, "pr-8", className)} {...props}>
      <Indicator><MenuPrimitive.CheckboxItemIndicator><CheckIcon className="text-primary" /></MenuPrimitive.CheckboxItemIndicator></Indicator>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup(props: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
}

function DropdownMenuRadioItem({ className, children, inset, ...props }: Omit<MenuPrimitive.RadioItem.Props, "className"> & { className?: string; inset?: boolean }) {
  return (
    <MenuPrimitive.RadioItem data-slot="dropdown-menu-radio-item" data-inset={inset || undefined} className={cn(itemClass, "pr-8", className)} {...props}>
      <Indicator><MenuPrimitive.RadioItemIndicator><CheckIcon className="text-primary" /></MenuPrimitive.RadioItemIndicator></Indicator>
      {children}
    </MenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({ className, inset, ...props }: React.ComponentProps<"div"> & { inset?: boolean }) {
  return <div data-slot="dropdown-menu-label" data-inset={inset || undefined} className={cn("px-2.5 py-1.5 text-xs font-medium text-muted-foreground data-inset:pl-8", className)} {...props} />
}

function DropdownMenuSeparator({ className, ...props }: Omit<MenuPrimitive.Separator.Props, "className"> & { className?: string }) {
  return <MenuPrimitive.Separator data-slot="dropdown-menu-separator" className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="dropdown-menu-shortcut" className={cn("ml-auto text-xs tracking-widest text-muted-foreground", className)} {...props} />
}

function DropdownMenuSub(props: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({ className, inset, children, ...props }: Omit<MenuPrimitive.SubmenuTrigger.Props, "className"> & { className?: string; inset?: boolean }) {
  return (
    <MenuPrimitive.SubmenuTrigger data-slot="dropdown-menu-sub-trigger" data-inset={inset || undefined} className={cn(itemClass, "data-popup-open:bg-hover", className)} {...props}>
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  )
}

function DropdownMenuSubContent({ className, ...props }: Omit<MenuPrimitive.Popup.Props, "className"> & { className?: string }) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner className="z-50 outline-none" alignOffset={-4} sideOffset={4} collisionPadding={8}>
        <MenuPrimitive.Popup data-slot="dropdown-menu-sub-content" className={cn(popupClass, "min-w-32", className)} {...props} />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
