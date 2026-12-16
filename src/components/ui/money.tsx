import { ArrowDownToLine, CircleCheck, CircleDashed, CircleHelp, Sigma } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * How certain an amount is. Every money figure on a decision surface carries one of these, so a
 * conditional saving is never read as a guaranteed one. Colour never carries the meaning alone.
 */
export type MoneyBasis = "verified" | "conditional" | "lower_bound" | "estimated" | "missing";

const BASIS: Record<MoneyBasis, { label: string; icon: typeof CircleCheck; tone: string }> = {
  verified: { label: "Ověřeno", icon: CircleCheck, tone: "text-success" },
  conditional: { label: "Podmíněně", icon: CircleDashed, tone: "text-warning" },
  lower_bound: { label: "Dolní mez", icon: ArrowDownToLine, tone: "text-muted-foreground" },
  estimated: { label: "Odhad", icon: Sigma, tone: "text-muted-foreground" },
  missing: { label: "Chybí údaje", icon: CircleHelp, tone: "text-warning" },
};

export function BasisTag({ basis, children, className }: { basis: MoneyBasis; children?: ReactNode; className?: string }) {
  const { label, icon: Icon, tone } = BASIS[basis];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap", tone, className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {children ?? label}
    </span>
  );
}

/** A display amount (already formatted by the caller's existing formatter) with its basis. */
export function MoneyFigure({
  value,
  basis,
  size = "md",
  className,
}: {
  value: ReactNode;
  basis?: MoneyBasis;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  return (
    <span className={cn("inline-flex flex-col gap-1", className)}>
      <span
        className={cn(
          "tabular font-semibold tracking-[-0.02em] whitespace-nowrap",
          size === "sm" && "text-sm",
          size === "md" && "text-lg",
          size === "lg" && "text-[28px] leading-tight tracking-[-0.03em]",
          size === "xl" && "text-[34px] leading-none tracking-[-0.035em] sm:text-[38px]",
          basis === "conditional" && "text-foreground/90",
        )}
      >
        {value}
      </span>
      {basis && <BasisTag basis={basis} />}
    </span>
  );
}
