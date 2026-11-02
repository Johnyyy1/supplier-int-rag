import { cn } from "@/lib/utils";

/** Three offers merging into one comparison. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-6 shrink-0", className)}>
      <rect width="32" height="32" rx="8" className="fill-ink" />
      <path
        d="M8 10h3.5l5 6M8 16h8.5M8 22h3.5l5-6H24"
        fill="none"
        className="stroke-ink-foreground"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-medium tracking-[-0.01em]", className)}>
      <LogoMark />
      <span className="whitespace-nowrap">Supplier Intelligence</span>
    </span>
  );
}
