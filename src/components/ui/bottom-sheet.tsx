"use client";

import { Drawer } from "@base-ui/react/drawer";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Native-feeling bottom sheet (thick glass, swipe to dismiss), sized to its content up to 85dvh. */
export function BottomSheet({
  open,
  onOpenChange,
  label,
  description,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <Drawer.Portal>
        <Drawer.Backdrop onMouseDown={(event) => event.preventDefault()} className="sheet-backdrop fixed inset-0 z-50 bg-[#0b0d14]/40" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center px-1.5">
          <Drawer.Popup render={(popupProps, state) => <div {...popupProps} aria-hidden={state.transitionStatus === "ending" || undefined} />} className={cn("sheet-popup glass-thick flex max-h-[85dvh] w-full max-w-[640px] flex-col rounded-t-[28px] outline-none", className)}>
            <Drawer.Title className="sr-only">{label}</Drawer.Title>
            {description && <Drawer.Description className="sr-only">{description}</Drawer.Description>}
            <div className="flex h-7 shrink-0 touch-none items-center justify-center" aria-hidden>
              <span className="h-[5px] w-9 rounded-full bg-border-strong" />
            </div>
            <Drawer.Content className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-[max(12px,env(safe-area-inset-bottom))]">
              {children}
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
