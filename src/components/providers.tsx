"use client";

import { MotionConfig } from "motion/react";
import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { spring } from "@/lib/motion";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem enableColorScheme={false} disableTransitionOnChange storageKey="si.theme">
      <MotionConfig reducedMotion="user" transition={spring}>
        <TooltipProvider delay={250}>{children}</TooltipProvider>
        {/* Centered so toasts never cover right-side evidence, inspectors or the Copilot composer. */}
        <Toaster position="bottom-center" offset={24} mobileOffset={{ bottom: 96 }} />
      </MotionConfig>
    </ThemeProvider>
  );
}
