"use client";

import { CircleAlert, FileText, FolderKanban, History, MessagesSquare, PanelLeft, Plus, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { StateMessage } from "@/components/state-message";
import { ConfirmDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { ConversationScope, ConversationSummary } from "@/lib/copilot/types";
import { formatDate } from "@/lib/format";
import { api, useApi } from "@/lib/uploads";
import { Conversation, type ListResponse } from "./conversation";

/** Query keys a page may pass to open the Copilot in its context; the server re-authorizes every id. */
export const CONTEXT = { project: "projectId", request: "requestId", comparison: "comparisonId", document: "documentId" } as const;

export function CopilotUnavailable({ compact = false }: { compact?: boolean }) {
  return (
    <StateMessage icon={MessagesSquare} title="Copilot v ukázce neběží" className={compact ? "flex-1 justify-center px-4" : "min-h-[60dvh] justify-center"}
      description="Copilot počítá a cituje nad daty pracovního prostoru v databázi, kterou veřejná ukázka nemá. Zbytek aplikace běží na ukázkových datech. Jak Copilot pracuje, popisuje repozitář na GitHubu.">
      <Button asChild variant="outline"><a href="https://github.com/Johnyyy1/supplier-int-rag#readme" target="_blank" rel="noopener noreferrer">Otevřít na GitHubu</a></Button>
    </StateMessage>
  );
}

export function scopeChips(scope: ConversationScope) {
  return [
    scope.project && { icon: FolderKanban, label: `Projekt: ${scope.project.name}`, href: `/projects/${scope.project.id}` },
    scope.request && { icon: History, label: `Požadavek: ${scope.request.name}${scope.comparison ? ` · porovnání ${formatDate(scope.comparison.createdAt)}` : ""}`, href: `/procurement/${scope.request.id}` },
    scope.document && { icon: FileText, label: `Dokument: ${scope.document.filename}${scope.document.supplier ? ` (${scope.document.supplier})` : ""}`, href: `/documents/${scope.document.id}` },
  ].filter(Boolean) as { icon: typeof FileText; label: string; href: string }[];
}

export function ScopeChips({ scope, className }: { scope: ConversationScope; className?: string }) {
  const chips = scopeChips(scope);
  return (
    <div className={className} aria-label="Kontext konverzace">
      {chips.length === 0
        ? <span className="text-xs text-muted-foreground">Bez kontextu: Copilot se zeptá, kterého projektu se otázka týká.</span>
        : chips.map((chip) => (
          <Link key={chip.href} href={chip.href} className="press inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-hover px-2.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <chip.icon className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{chip.label}</span>
          </Link>
        ))}
    </div>
  );
}

export function CopilotView() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("c");
  const list = useApi<ListResponse>("/api/copilot/conversations");
  const [createError, setCreateError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Without a conversation id, open (or reuse) an empty conversation for the requested context.
  const creating = useRef<string | null>(null);
  const contextKey = id ? null : params.toString();
  useEffect(() => {
    if (contextKey === null) {
      creating.current = null; // a conversation is open; the next "Nová" must create again
      return;
    }
    if (creating.current === contextKey) return;
    creating.current = contextKey;
    const search = new URLSearchParams(contextKey);
    const body = Object.fromEntries(Object.entries(CONTEXT).flatMap(([key, field]) => (search.get(key) ? [[field, search.get(key)]] : [])));
    api.send<{ id: string }>("/api/copilot/conversations", "POST", body)
      .then((r) => router.replace(`/copilot?c=${r.id}`))
      .catch((e: Error) => setCreateError(e.message));
  }, [contextKey, router]);

  // 401: public demo without an account; 503: deployment without a database. The Copilot needs both.
  if (list.error?.status === 401 || list.error?.status === 503) return <CopilotUnavailable />;

  const sidebar = <ConversationList list={list.data?.conversations ?? null} current={id} />;
  const title = list.data?.conversations.find((c) => c.id === id)?.title;
  return (
    <div className="flex h-full min-h-[420px] gap-3 px-2.5">
      <aside aria-label="Konverzace" className="hidden w-64 shrink-0 flex-col rounded-[18px] bg-surface shadow-panel lg:flex">{sidebar}</aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-surface shadow-panel">
        {createError ? (
          <StateMessage role="alert" icon={CircleAlert} title="Konverzaci se nepodařilo otevřít" description={createError} className="flex-1 justify-center">
            <Button asChild variant="outline"><Link href="/copilot">Otevřít Copilota bez kontextu</Link></Button>
          </StateMessage>
        ) : id ? (
          <Conversation key={id} id={id} config={list.data?.copilot ?? null} onChanged={list.reload}
            header={(detail, busy) => (
              <header className="flex items-center gap-2 border-b px-3 py-2.5 md:px-5">
                <Sheet open={sheet} onOpenChange={setSheet}>
                  <SheetTrigger asChild><Button variant="ghost" size="icon" className="lg:hidden" aria-label="Zobrazit konverzace"><PanelLeft aria-hidden="true" /></Button></SheetTrigger>
                  <SheetContent side="left" className="gap-0 p-0 pt-10" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setSheet(false); }}>
                    <SheetTitle className="sr-only">Konverzace</SheetTitle>
                    {sidebar}
                  </SheetContent>
                </Sheet>
                <div className="min-w-0 flex-1">
                  <h1 className="truncate text-[15px] font-semibold tracking-[-0.01em]">{title ?? detail.conversation.title}</h1>
                  <ScopeChips scope={detail.scope} className="mt-1 flex flex-wrap gap-1.5" />
                </div>
                <Button variant="ghost" size="icon" aria-label="Smazat konverzaci" onClick={() => setDeleting(true)} disabled={busy}><Trash2 aria-hidden="true" /></Button>
                <ConfirmDialog open={deleting} onOpenChange={setDeleting} title="Smazat konverzaci?" description="Konverzace zmizí z historie. Data projektu se nemění." confirmLabel="Smazat konverzaci"
                  onConfirm={async () => { await fetch(`/api/copilot/conversations/${id}`, { method: "DELETE" }).then((r) => { if (!r.ok) throw new Error(); }); list.reload(); router.push("/copilot"); }} />
              </header>
            )} />
        ) : (
          <p role="status" className="p-4 text-sm text-muted-foreground md:p-6">Otevírám konverzaci…</p>
        )}
      </div>
    </div>
  );
}

function ConversationList({ list, current }: { list: ConversationSummary[] | null; current: string | null }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase("cs");
  const visible = list?.filter((c) => c.title.toLocaleLowerCase("cs").includes(needle)) ?? null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
        <h2 className="ps-1 text-sm font-semibold">Konverzace</h2>
        <Button asChild variant="outline" size="sm"><Link href="/copilot"><Plus aria-hidden="true" />Nová</Link></Button>
      </div>
      <div className="px-3 pb-2">
        <label className="control-field flex h-8 items-center gap-2 rounded-[9px] border border-border-strong bg-panel px-2.5 focus-within:border-primary">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">Hledat v historii</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Hledat v historii…" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground" />
        </label>
      </div>
      <nav aria-label="Historie konverzací" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {visible === null ? <p role="status" className="px-2 py-1.5 text-table text-muted-foreground">Načítám…</p>
          : list?.length === 0 ? <p className="px-2 py-1.5 text-table text-muted-foreground">Zatím žádné konverzace.</p>
          : visible.length === 0 ? <p className="px-2 py-1.5 text-table text-muted-foreground">Žádná odpovídající konverzace.</p>
          : (
            <ul className="space-y-0.5">
              {visible.map((c) => (
                <li key={c.id}>
                  <Link href={`/copilot?c=${c.id}`} aria-current={c.id === current ? "page" : undefined}
                    className="row block rounded-lg px-2.5 py-2 text-table outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-selected aria-[current=page]:font-medium">
                    <span className="line-clamp-2 wrap-anywhere">{c.title}</span>
                    <span className="tabular mt-0.5 block text-xs text-muted-foreground">{formatDate(c.updatedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </nav>
    </div>
  );
}
