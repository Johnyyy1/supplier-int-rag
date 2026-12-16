import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"

/** `asChild` for Base UI parts: the single child element becomes the `render` target. */
export function renderChild(asChild: boolean | undefined, children: React.ReactNode) {
  return asChild && React.isValidElement(children)
    ? { render: children as React.ReactElement<Record<string, unknown>>, children: undefined }
    : { children }
}

/** Minimal Slot for plain elements: merges our props into the single child. */
export function Slot({ children, ref, ...props }: React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode; ref?: React.Ref<HTMLElement> }) {
  if (!React.isValidElement<Record<string, unknown>>(children)) return null
  const childRef = (children.props as { ref?: React.Ref<HTMLElement> }).ref
  return React.cloneElement(children, { ...mergeProps(props as object, children.props), ref: ref ?? childRef })
}
