"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { renderChild } from "./slot"

type WithAsChild<T> = Omit<T, "render"> & { asChild?: boolean; children?: React.ReactNode }

function Sheet(props: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ asChild, children, ...props }: WithAsChild<SheetPrimitive.Trigger.Props>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} {...renderChild(asChild, children)} />
}

function SheetClose({ asChild, children, ...props }: WithAsChild<SheetPrimitive.Close.Props>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} {...renderChild(asChild, children)} />
}

/** Thick-glass side panel floating 8px off its edge. Bottom sheets use `BottomSheet`. */
function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: SheetPrimitive.Popup.Props & { side?: "left" | "right"; showCloseButton?: boolean; className?: string }) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Backdrop onMouseDown={(event) => event.preventDefault()} className="dialog-backdrop fixed inset-0 z-50 bg-[#0b1020]/20 dark:bg-black/45" />
      <SheetPrimitive.Popup
        render={(popupProps, state) => <div {...popupProps} aria-hidden={state.transitionStatus === "ending" || undefined} />}
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          "side-panel glass-thick fixed inset-y-2 z-50 flex w-[min(22rem,calc(100%-1rem))] flex-col gap-4 rounded-3xl text-sm text-foreground outline-none",
          side === "left" ? "left-2" : "right-2",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close render={<Button variant="ghost" size="icon-sm" className="absolute top-3 right-3" />}>
            <XIcon />
            <span className="sr-only">Zavřít</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex flex-col gap-0.5 p-4", className)} {...props} />
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-footer" className={cn("mt-auto flex flex-col gap-2 p-4", className)} {...props} />
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props & { className?: string }) {
  return <SheetPrimitive.Title data-slot="sheet-title" className={cn("text-base font-semibold text-foreground", className)} {...props} />
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props & { className?: string }) {
  return <SheetPrimitive.Description data-slot="sheet-description" className={cn("text-sm text-muted-foreground", className)} {...props} />
}

export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetHeader, SheetFooter, SheetTitle, SheetDescription }
