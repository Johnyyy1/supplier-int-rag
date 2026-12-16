import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

/** Shared shape for empty, error and placeholder states: what this is, then one way forward. */
export function StateMessage({
  icon: Icon,
  title,
  description,
  children,
  className,
  role,
}: {
  icon: LucideIcon;
  title: string;
  description: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  role?: "alert";
}) {
  return (
    <div role={role} className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      <span className="materialize mb-4 grid size-11 place-items-center rounded-xl bg-hover text-muted-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)]">
        <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
      <p className="mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted-foreground">{description}</p>
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
