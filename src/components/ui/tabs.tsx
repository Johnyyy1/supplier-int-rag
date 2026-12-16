"use client"

import * as React from "react"
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

function Tabs({ className, ...props }: Omit<TabsPrimitive.Root.Props, "className"> & { className?: string }) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("group/tabs flex gap-2 data-[orientation=horizontal]:flex-col", className)} {...props} />
}

const tabsListVariants = cva("group/tabs-list relative isolate inline-flex w-fit items-center text-muted-foreground", {
  variants: {
    variant: {
      default: "h-9 gap-0.5 rounded-[11px] bg-hover p-[3px]",
      line: "gap-1 bg-transparent",
    },
  },
  defaultVariants: { variant: "default" },
})

/** The indicator glides between tabs (Base UI measures the active tab; CSS animates it). */
function TabsList({ className, variant = "default", children, ...props }: Omit<TabsPrimitive.List.Props, "className"> & VariantProps<typeof tabsListVariants> & { className?: string }) {
  return (
    <TabsPrimitive.List data-slot="tabs-list" data-variant={variant} className={cn(tabsListVariants({ variant }), className)} {...props}>
      {children}
      <TabsPrimitive.Indicator
        className={cn(
          "absolute -z-10 transition-[left,width,top,height] duration-(--dur-segment) ease-(--ease-out) motion-reduce:transition-none",
          variant === "line"
            ? "bottom-0 left-(--active-tab-left) h-0.5 w-(--active-tab-width) rounded-full bg-foreground"
            : "raised top-(--active-tab-top) left-(--active-tab-left) h-(--active-tab-height) w-(--active-tab-width) rounded-lg"
        )}
      />
    </TabsPrimitive.List>
  )
}

function TabsTrigger({ className, ...props }: Omit<TabsPrimitive.Tab.Props, "className"> & { className?: string }) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-full flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors duration-(--dur-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-active:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:px-2",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: Omit<TabsPrimitive.Panel.Props, "className"> & { className?: string }) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn("flex-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
