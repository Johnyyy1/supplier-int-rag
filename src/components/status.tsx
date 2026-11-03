import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  CircleX,
  Clock,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import type { RowStatus } from "@/lib/domain/comparison";
import type { ProcessingStatus, ProjectStatus } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

type Tone = "success" | "warning" | "danger" | "neutral" | "info";

const TONE: Record<Tone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  neutral: "text-muted-foreground",
  info: "text-primary",
};

/** Icon plus text, so state never depends on color alone. */
export function Status({
  icon: Icon,
  tone,
  children,
  className,
}: {
  icon: LucideIcon;
  tone: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-table whitespace-nowrap", TONE[tone], className)}>
      <Icon className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span className="font-medium">{children}</span>
    </span>
  );
}

const ROW: Record<RowStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  verified: { icon: CircleCheck, tone: "success", label: "Ověřeno" },
  needs_review: { icon: CircleDashed, tone: "warning", label: "Ke kontrole" },
  incomplete: { icon: CircleAlert, tone: "warning", label: "Neúplné" },
  unmatched: { icon: CircleSlash, tone: "danger", label: "Nespárováno" },
};
export const ROW_STATUS_LABEL = Object.fromEntries(
  Object.entries(ROW).map(([key, value]) => [key, value.label]),
) as Record<RowStatus, string>;

export function RowStatusLabel({ status }: { status: RowStatus }) {
  const { icon, tone, label } = ROW[status];
  return (
    <Status icon={icon} tone={tone}>
      {label}
    </Status>
  );
}

const PROJECT: Record<ProjectStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  draft: { icon: Clock, tone: "neutral", label: "Koncept" },
  needs_review: { icon: CircleDashed, tone: "warning", label: "Ke kontrole" },
  ready: { icon: CircleDot, tone: "info", label: "Připraveno" },
  completed: { icon: CircleCheck, tone: "success", label: "Dokončeno" },
};

export function ProjectStatusLabel({ status }: { status: ProjectStatus }) {
  const { icon, tone, label } = PROJECT[status];
  return (
    <Status icon={icon} tone={tone}>
      {label}
    </Status>
  );
}

const DOCUMENT: Record<ProcessingStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  uploaded: { icon: Clock, tone: "neutral", label: "Nahráno" },
  queued: { icon: Clock, tone: "neutral", label: "Ve frontě" },
  processing: { icon: LoaderCircle, tone: "info", label: "Zpracovává se" },
  parsing: { icon: LoaderCircle, tone: "info", label: "Čte se soubor" },
  extracting: { icon: LoaderCircle, tone: "info", label: "Extrahují se data" },
  completed: { icon: CircleCheck, tone: "success", label: "Zpracováno" },
  needs_review: { icon: CircleDashed, tone: "warning", label: "Ke kontrole" },
  ready: { icon: CircleCheck, tone: "success", label: "Zpracováno" },
  failed: { icon: CircleX, tone: "danger", label: "Selhalo" },
};

export function DocumentStatusLabel({ status }: { status: ProcessingStatus }) {
  const { icon, tone, label } = DOCUMENT[status];
  return (
    <Status icon={icon} tone={tone}>
      {label}
    </Status>
  );
}
