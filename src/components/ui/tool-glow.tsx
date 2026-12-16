"use client";

import { useReducedMotion } from "motion/react";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
import { VoiceBeam } from "voice-glow";

/**
 * voice-glow around the Copilot's tool progress. No microphone, no audio: the level is a slow,
 * synthetic pulse that only means "a tool is running". It rests flat when idle or with reduced motion.
 */
export function ToolGlow({ active, children, className }: { active: boolean; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const level = () => (!active || reduce ? 0.18 : 0.32 + 0.22 * Math.sin(performance.now() / 420) ** 2);
  return (
    <VoiceBeam type="pill" level={level} idle={0.18} theme={resolvedTheme === "dark" ? "dark" : "light"} colorVariant="ocean" className={className}>
      {children}
    </VoiceBeam>
  );
}
