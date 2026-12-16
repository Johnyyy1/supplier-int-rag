"use client";

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./dialog";
import { cn } from "@/lib/utils";

type AppDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  size?: "compact" | "standard" | "large";
  trigger?: ReactNode;
  children?: ReactNode;
  loading?: boolean;
  dismissible?: boolean;
  contentProps?: ComponentProps<typeof DialogContent>;
};

export function AppDialogHeader({ title, description }: Pick<AppDialogProps, "title" | "description">) {
  return <header className="shrink-0 space-y-1.5 px-6 pt-6 pb-5">
    <DialogTitle className="text-lg leading-[1.3] font-semibold tracking-[-0.015em]">{title}</DialogTitle>
    {description && <DialogDescription className="leading-[1.6]">{description}</DialogDescription>}
  </header>;
}

export function AppDialogBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-h-0 overflow-y-auto overscroll-contain px-6 pb-6", className)} {...props} />;
}

export function AppDialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex shrink-0 flex-wrap justify-end gap-2 rounded-b-2xl border-t bg-hover/50 px-6 py-4 [&_button]:min-h-10 [&_button]:whitespace-normal pointer-coarse:[&_button]:min-h-11", className)} {...props} />;
}

export function AppDialog({ open, onOpenChange, title, description, size = "standard", trigger, children, loading, dismissible = true, contentProps }: AppDialogProps) {
  // Base UI returns focus to the trigger, or to the element focused before opening.
  return <Dialog open={open} disablePointerDismissal={!dismissible || loading} onOpenChange={(next) => { if (!loading) onOpenChange(next); }}>
    {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
    <DialogContent {...contentProps} showCloseButton={false}
      aria-busy={loading || undefined}
      className={cn("app-dialog flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0", { "sm:max-w-[460px]": size === "compact", "sm:max-w-[520px]": size === "standard", "sm:max-w-[640px]": size === "large" }, contentProps?.className)}>
      <AppDialogHeader title={title} description={description} />
      {children}
    </DialogContent>
  </Dialog>;
}

export function FormDialog({ children, actions, onSubmit, ...props }: AppDialogProps & {
  actions: ReactNode;
  onSubmit: ComponentProps<"form">["onSubmit"];
}) {
  return <AppDialog {...props} dismissible={false}>
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-col">
      <AppDialogBody>{children}</AppDialogBody>
      <AppDialogFooter>{actions}</AppDialogFooter>
    </form>
  </AppDialog>;
}

export function ConfirmDialog({ onConfirm, confirmLabel = "Odstranit projekt", destructive = true, loading = false, ...props }: AppDialogProps & {
  onConfirm: () => void | Promise<void>;
  confirmLabel?: string;
  destructive?: boolean;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = loading || pending;
  async function confirm() {
    if (busy || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError("");
    try { await onConfirm(); props.onOpenChange(false); }
    catch { setError("Akci se nepodařilo dokončit. Zkuste to znovu."); }
    finally { submitting.current = false; setPending(false); }
  }
  return <AppDialog {...props} size="compact" loading={busy} dismissible={!destructive}
    contentProps={{ ...props.contentProps, initialFocus: cancelRef }}>
    {error && <AppDialogBody><p role="alert" className="text-sm text-destructive">{error}</p></AppDialogBody>}
    <AppDialogFooter>
      <Button ref={cancelRef} type="button" variant="outline" disabled={busy} onClick={() => props.onOpenChange(false)}>Zrušit</Button>
      <Button type="button" loading={busy} className={destructive ? "dialog-destructive" : undefined} onClick={confirm}>
        {confirmLabel}
      </Button>
    </AppDialogFooter>
  </AppDialog>;
}
