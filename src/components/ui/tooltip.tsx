"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import { cn } from "@/lib/utils"
import { renderChild } from "./slot"

function TooltipProvider({ delayDuration = 250, delay, ...props }: TooltipPrimitive.Provider.Props & { delayDuration?: number }) {
  return <TooltipPrimitive.Provider delay={delay ?? delayDuration} closeDelay={0} {...props} />
}

function Tooltip(props: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({ asChild, children, ...props }: Omit<TooltipPrimitive.Trigger.Props, "render"> & { asChild?: boolean; children?: React.ReactNode }) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} {...renderChild(asChild, children)} />
}

function TooltipContent({
  className,
  side = "top",
  align = "center",
  sideOffset = 8,
  children,
  ...props
}: Omit<TooltipPrimitive.Popup.Props, "className"> & { className?: string; side?: "top" | "bottom" | "left" | "right"; align?: "start" | "center" | "end"; sideOffset?: number }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner className="z-50" side={side} align={align} sideOffset={sideOffset} collisionPadding={8}>
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          role="tooltip"
          className={cn("tooltip w-fit max-w-xs rounded-lg bg-foreground px-2.5 py-1.5 text-xs leading-snug text-background shadow-floating text-pretty", className)}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
