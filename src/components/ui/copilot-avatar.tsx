"use client";

import { BotAvatar } from "bot-avatars";
import { useReducedMotion } from "motion/react";
import type { ComponentProps } from "react";

/** The Copilot's face: one character everywhere. Decorative; the text next to it names the Copilot. */
export function CopilotAvatar({ paused, ...props }: Omit<ComponentProps<typeof BotAvatar>, "type">) {
  const reduce = useReducedMotion();
  return (
    <span aria-hidden className="flex shrink-0">
      <BotAvatar type="square" theme="auto" paused={paused ?? !!reduce} {...props} />
    </span>
  );
}
