import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { LoaderCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import { Slot } from "./slot"

// Shopify-style solid controls on content; glass variants only on floating chrome (never glass on glass).
const buttonVariants = cva(
  "press group/button relative inline-flex shrink-0 items-center justify-center rounded-lg text-sm font-medium whitespace-nowrap outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background pointer-coarse:min-h-10 disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/30 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "ink",
        accent: "bg-primary text-primary-foreground shadow-control hover:bg-[color-mix(in_oklab,var(--primary),var(--foreground)_12%)]",
        outline: "solid text-foreground hover:bg-hover aria-expanded:bg-hover",
        secondary: "bg-hover text-foreground hover:bg-[color-mix(in_oklab,var(--hover),var(--foreground)_6%)] aria-expanded:bg-[color-mix(in_oklab,var(--hover),var(--foreground)_6%)]",
        ghost: "text-foreground hover:bg-hover aria-expanded:bg-hover",
        glass: "glass-thin rounded-full text-foreground",
        destructive: "bg-destructive-subtle text-destructive hover:bg-[color-mix(in_oklab,var(--destructive-subtle),var(--destructive)_12%)]",
        link: "h-auto! px-0! text-primary underline-offset-4 hover:underline active:scale-100!",
      },
      size: {
        default: "h-9 gap-2 px-3.5 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        xs: "h-6 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-[9px] px-2.5 text-[13px] [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-10 gap-2 px-4",
        icon: "size-9",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 rounded-[9px]",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  children,
  disabled,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    loading?: boolean
  }) {
  const shared = {
    "data-slot": "button",
    "data-variant": variant,
    "data-size": size,
    "aria-busy": loading || undefined,
    className: cn(buttonVariants({ variant, size }), className),
  }
  if (asChild) return <Slot {...shared} {...(props as React.HTMLAttributes<HTMLElement>)}>{children}</Slot>
  return (
    <button {...shared} disabled={disabled || loading} {...props}>
      <span className={cn("button-content inline-flex items-center justify-center gap-[inherit]", loading && "opacity-0")}>{children}</span>
      {loading && <LoaderCircle aria-hidden="true" className="button-spinner spin absolute inset-0 m-auto size-4" />}
    </button>
  )
}

export { Button, buttonVariants }
