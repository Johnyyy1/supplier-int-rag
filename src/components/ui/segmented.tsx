"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

type Item = { label: ReactNode; value: string; href?: string; count?: number; disabled?: boolean };

/**
 * Segmented control (Maturitni-RAG). `glass` sits in chrome; `solid` is the control inside content.
 * The raised pill rides between segments with a shared layout animation. Arrow keys move the choice.
 */
export function Segmented({
  items,
  value,
  onChange,
  label,
  material = "solid",
  size = "default",
  className,
}: {
  items: Item[];
  value: string;
  onChange?: (value: string) => void;
  label: string;
  material?: "glass" | "solid";
  size?: "sm" | "default";
  className?: string;
}) {
  const id = useId();
  const reduce = useReducedMotion();
  const isNav = items.some((i) => i.href);
  const enabled = items.filter((i) => !i.disabled);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (isNav || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const at = enabled.findIndex((i) => i.value === value);
    const next =
      event.key === "Home" ? enabled[0]
      : event.key === "End" ? enabled[enabled.length - 1]
      : enabled[(at + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length];
    if (!next) return;
    onChange?.(next.value);
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
  }

  const Wrapper = isNav ? "nav" : "div";
  return (
    <Wrapper
      aria-label={label}
      role={isNav ? undefined : "radiogroup"}
      onKeyDown={onKeyDown}
      className={cn(
        "isolate inline-flex max-w-full items-center gap-0.5 overflow-x-auto p-[3px] [scrollbar-width:none]",
        material === "solid" ? "rounded-[11px] bg-hover" : "glass-thin rounded-full",
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        const inner = (
          <>
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                transition={reduce ? { duration: 0 } : spring}
                className={cn("raised absolute inset-0 -z-10", material === "solid" ? "rounded-lg" : "rounded-full")}
              />
            )}
            <span className="relative inline-flex items-center gap-1.5">
              {item.label}
              {item.count !== undefined && <span className="tabular text-[11.5px] font-medium text-muted-foreground">{item.count}</span>}
            </span>
          </>
        );
        const cls = cn(
          "press relative inline-flex shrink-0 items-center justify-center whitespace-nowrap outline-none transition-colors duration-(--dur-hover) focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
          material === "solid" ? "rounded-lg" : "rounded-full",
          size === "sm" ? "h-7 px-2.5 text-[13px]" : "h-8 px-3.5 text-[13px]",
          active ? "font-semibold text-foreground" : "font-medium text-muted-foreground hover:text-foreground",
        );
        return item.href ? (
          <Link key={item.value} href={item.href} aria-current={active ? "page" : undefined} className={cls}>
            {inner}
          </Link>
        ) : (
          <button
            key={item.value}
            type="button"
            role="radio"
            data-value={item.value}
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange?.(item.value)}
            className={cls}
          >
            {inner}
          </button>
        );
      })}
    </Wrapper>
  );
}
