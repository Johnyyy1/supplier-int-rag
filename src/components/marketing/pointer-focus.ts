import type { FocusEvent, KeyboardEvent, PointerEvent } from "react";

// Radix Tabs focuses triggers from onMouseDown, which Chrome reports as :focus-visible.
// Marks a trigger while the pointer owns its focus, so the ring stays keyboard-only.
export const pointerFocus = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => { event.currentTarget.dataset.pointer = ""; },
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => { delete event.currentTarget.dataset.pointer; },
  onBlur: (event: FocusEvent<HTMLElement>) => { delete event.currentTarget.dataset.pointer; },
};
