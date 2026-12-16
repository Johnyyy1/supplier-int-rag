"use client";

import { Maximize2, Plus, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useShell, type CopilotScope } from "@/components/app/shell-context";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { CopilotAvatar } from "@/components/ui/copilot-avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, useApi } from "@/lib/uploads";
import { Conversation, type ListResponse } from "./conversation";
import { CONTEXT, CopilotUnavailable, ScopeChips } from "./copilot-view";

const DESKTOP = "(min-width: 1024px)";
function subscribeMedia(notify: () => void) {
  const query = matchMedia(DESKTOP);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

/**
 * The Copilot as a contextual workspace: closed by default, opened with the topbar button or ⌘J.
 * On desktop it is a panel that pushes the page aside (it never covers evidence or tables);
 * on phones it is a bottom sheet. It reuses one conversation per page context.
 */
export function CopilotDock() {
  const { copilotOpen, setCopilotOpen, scope } = useShell();
  const desktop = useSyncExternalStore(subscribeMedia, () => matchMedia(DESKTOP).matches, () => true);
  // Mount the conversation only once it has been asked for: no request on page load.
  const [opened, setOpened] = useState(false);
  if (copilotOpen && !opened) setOpened(true);
  const panel = opened ? <DockBody scope={scope} onClose={() => setCopilotOpen(false)} /> : null;

  if (!desktop) {
    return (
      <BottomSheet open={copilotOpen} onOpenChange={setCopilotOpen} label="Copilot" description="Otázky k datům tohoto prostoru" className="h-[85dvh]">
        {panel}
      </BottomSheet>
    );
  }
  return (
    <aside id="copilot-dock" aria-label="Copilot" aria-hidden={!copilotOpen || undefined} data-open={copilotOpen} inert={!copilotOpen} className="copilot-dock relative z-30 hidden shrink-0 overflow-hidden lg:block">
      <div className="copilot-dock-panel glass-thick absolute inset-y-2.5 end-2.5 flex w-[calc(min(404px,38vw)-10px)] flex-col overflow-hidden rounded-[22px]">
        {panel}
      </div>
    </aside>
  );
}

function DockBody({ scope, onClose }: { scope: CopilotScope; onClose: () => void }) {
  const pathname = usePathname();
  const list = useApi<ListResponse>("/api/copilot/conversations");
  const key = JSON.stringify(scope);
  const [threads, setThreads] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(new Set<string>());
  const id = threads[key];
  const unavailable = list.error?.status === 401 || list.error?.status === 503;

  useEffect(() => {
    if (id || unavailable || pending.current.has(key)) return;
    pending.current.add(key);
    const s = JSON.parse(key) as CopilotScope;
    const body = Object.fromEntries(Object.entries(CONTEXT).flatMap(([k, field]) => (s[k as keyof CopilotScope] ? [[field, s[k as keyof CopilotScope]]] : [])));
    api.send<{ id: string }>("/api/copilot/conversations", "POST", body)
      .then((r) => setThreads((t) => ({ ...t, [key]: r.id })))
      .catch((e: Error & { status?: number }) => { if (e.status !== 401 && e.status !== 503) setError(e.message); })
      .finally(() => pending.current.delete(key));
  }, [id, key, unavailable]);

  function startNew() {
    setThreads((t) => {
      const next = { ...t };
      delete next[key];
      return next;
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2.5 px-3.5 pt-3 pb-2">
        <CopilotAvatar size={32} interactive={false} />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Copilot</h2>
          <p className="truncate text-xs text-muted-foreground">Ověřené odpovědi z dat prostoru</p>
        </div>
        <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Nová konverzace" onClick={startNew} disabled={!id}><Plus aria-hidden="true" /></Button></TooltipTrigger><TooltipContent>Nová konverzace</TooltipContent></Tooltip>
        <Tooltip><TooltipTrigger asChild><Button asChild variant="ghost" size="icon-sm"><Link href={id ? `/copilot?c=${id}` : "/copilot"} aria-label="Otevřít na celou stránku" onClick={onClose}><Maximize2 aria-hidden="true" /></Link></Button></TooltipTrigger><TooltipContent>Otevřít na celou stránku</TooltipContent></Tooltip>
        <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Zavřít Copilota" onClick={onClose}><X aria-hidden="true" /></Button></TooltipTrigger><TooltipContent>Zavřít · ⌘J</TooltipContent></Tooltip>
      </header>
      {unavailable ? <CopilotUnavailable compact />
        : error ? <p role="alert" className="m-3.5 rounded-xl bg-destructive-subtle p-3 text-sm text-destructive">{error}</p>
        : !id || pathname === "/copilot" ? (
          pathname === "/copilot"
            ? <p className="m-3.5 text-sm text-muted-foreground">Konverzace je otevřená na celé stránce.</p>
            : <div role="status" aria-label="Otevírám konverzaci" className="space-y-3 p-3.5"><div className="h-6 w-2/3 skeleton rounded-full" /><div className="h-11 skeleton rounded-xl" /><div className="h-11 skeleton rounded-xl" /></div>
        ) : (
          <Conversation key={id} id={id} config={list.data?.copilot ?? null} onChanged={list.reload} variant="dock"
            header={(detail) => <ScopeChips scope={detail.scope} className="flex flex-wrap gap-1.5 px-3.5 pb-2" />} />
        )}
    </div>
  );
}
