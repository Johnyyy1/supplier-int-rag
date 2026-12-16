"use client"

import * as React from "react"
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { CheckIcon, MinusIcon } from "lucide-react"
import { cn } from "@/lib/utils"

type CheckboxProps = Omit<CheckboxPrimitive.Root.Props, "checked" | "className"> & {
  className?: string
  /** Radix-compatible: `"indeterminate"` maps to Base UI's `indeterminate`. */
  checked?: boolean | "indeterminate"
}

function Checkbox({ className, checked, ...props }: CheckboxProps) {
  const indeterminate = checked === "indeterminate"
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      checked={indeterminate ? false : checked}
      indeterminate={indeterminate || undefined}
      className={cn(
        "peer press relative flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-input bg-panel outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-content-center text-current [&>svg]:size-3 [&>svg]:stroke-3">
        {indeterminate ? <MinusIcon /> : <CheckIcon />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
