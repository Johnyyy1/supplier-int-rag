"use client";

import { ArrowUp, CircleAlert, CircleCheck, CircleSlash, FileText, FolderKanban, History, LoaderCircle, MessagesSquare, PanelLeft, Plus, Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { StateMessage } from "@/components/state-message";
import { Status } from "@/components/status";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/app-dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { TOOL_LABEL, type ConversationScope, type ConversationSummary, type CopilotMessage, type StreamEvent } from "@/lib/copilot/types";
import { formatDate } from "@/lib/format";
import { api, useApi } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import { AnswerView } from "./answer-view";

interface CopilotConfig { configured: boolean; misconfigured?: boolean; provider?: string; model?: string; dataBoundary?: string; scripted?: boolean }
interface ListResponse { conversations: ConversationSummary[]; copilot: CopilotConfig }
interface Detail { conversation: ConversationSummary; scope: ConversationScope; messages: CopilotMessage[] }
interface Turn { question: string; tools: Extract<StreamEvent, { type: "tool" }>[]; verifying: boolean }

/** Query keys a page may pass to open the Copilot in its context; the server re-authorizes every id. */
const CONTEXT = { project: "projectId", request: "requestId", comparison: "comparisonId", document: "documentId" } as const;
const MAX_QUESTION = 2000;

export function CopilotView() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("c");
  const list = useApi<ListResponse>("/api/copilot/conversations");
  const [createError, setCreateError] = useState<string | null>(null);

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
  if (list.error?.status === 401 || list.error?.status === 503) return (
    <StateMessage icon={MessagesSquare} title="Copilot v ukázce neběží" className="min-h-[60dvh] justify-center"
      description="Copilot počítá a cituje nad daty pracovního prostoru v databázi, kterou veřejná ukázka nemá. Zbytek aplikace běží na ukázkových datech. Jak Copilot pracuje, popisuje repozitář na GitHubu.">
      <Button asChild variant="outline"><a href="https://github.com/Johnyyy1/supplier-int-rag#readme" target="_blank" rel="noopener noreferrer">Otevřít na GitHubu</a></Button>
    </StateMessage>
  );

  const sidebar = <ConversationList list={list.data?.conversations ?? null} current={id} />;
  return (
    <div className="flex h-full min-h-0">
      <aside aria-label="Konverzace" className="hidden w-56 shrink-0 flex-col border-e bg-card lg:flex">{sidebar}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {createError ? (
          <StateMessage role="alert" icon={CircleAlert} title="Konverzaci se nepodařilo otevřít" description={createError} className="min-h-[60dvh] justify-center">
            <Button asChild variant="outline"><Link href="/copilot">Otevřít Copilota bez kontextu</Link></Button>
          </StateMessage>
        ) : id ? (
          <Conversation key={id} id={id} title={list.data?.conversations.find((c) => c.id === id)?.title} config={list.data?.copilot ?? null} sidebar={sidebar} onChanged={list.reload} />
        ) : (
          <p role="status" className="p-4 text-sm text-muted-foreground md:p-6">Otevírám konverzaci…</p>
        )}
      </div>
    </div>
  );
}

function ConversationList({ list, current }: { list: ConversationSummary[] | null; current: string | null }) {
  const [query, setQuery] = useState("");
  const filtered = list?.filter(c => c.title.toLocaleLowerCase("cs").includes(query.trim().toLocaleLowerCase("cs")));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
        <h2 className="text-sm font-medium">Konverzace</h2>
        <Button asChild variant="ghost" size="sm"><Link href="/copilot"><Plus aria-hidden="true" />Nová</Link></Button>
      </div>
      {!!list?.length && <div className="px-3 pt-3"><Input type="search" className="h-8" aria-label="Hledat v konverzacích" placeholder="Hledat v historii…" value={query} onChange={event => setQuery(event.target.value)} /></div>}
      <nav aria-label="Historie konverzací" className="min-h-0 flex-1 overflow-y-auto p-2">
        {list === null ? <p role="status" className="px-2 py-1.5 text-table text-muted-foreground">Načítám…</p>
          : list.length === 0 ? <p className="px-2 py-1.5 text-table text-muted-foreground">Zatím žádné konverzace.</p>
          : (
            <ul className="space-y-0.5">
              {!filtered?.length && <li className="p-2 text-table text-muted-foreground">Žádná odpovídající konverzace.</li>}
              {filtered?.map((c) => (
                <li key={c.id}>
                  <Link href={`/copilot?c=${c.id}`} aria-current={c.id === current ? "page" : undefined}
                    className="block rounded-md px-2 py-1.5 text-table hover:bg-muted aria-[current=page]:bg-primary-subtle aria-[current=page]:text-primary aria-[current=page]:font-medium">
                    <span className="line-clamp-2 wrap-anywhere" title={c.title}>{c.title}</span>
                    <span className="tabular block text-xs text-muted-foreground">{formatDate(c.updatedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </nav>
    </div>
  );
}

function Conversation({ id, title, config, sidebar, onChanged }: { id: string; title?: string; config: CopilotConfig | null; sidebar: React.ReactNode; onChanged: () => void }) {
  const router = useRouter();
  const detail = useApi<Detail>(`/api/copilot/conversations/${id}`);
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [syncedFrom, setSyncedFrom] = useState<Detail | null>(null);
  if (detail.data && detail.data !== syncedFrom) {
    setSyncedFrom(detail.data);
    setMessages(detail.data.messages);
  }
  const [turn, setTurn] = useState<Turn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [sheet, setSheet] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length, turn?.tools.length]);
  useEffect(() => () => abort.current?.abort(), []);

  if (detail.loading && !detail.data) return <p role="status" className="p-4 text-sm text-muted-foreground md:p-6">Načítám konverzaci…</p>;
  if (!detail.data)
    return (
      <StateMessage icon={MessagesSquare} title={detail.error?.status === 404 ? "Konverzaci jsme nenašli" : "Konverzaci se nepodařilo načíst"} description={detail.error?.message ?? ""} className="min-h-[60dvh] justify-center">
        <Button asChild><Link href="/copilot">Nová konverzace</Link></Button>
      </StateMessage>
    );

  const { scope, conversation } = detail.data;
  const ready = config?.configured === true;

  async function ask(raw: string) {
    const question = raw.trim();
    if (!question || turn || !ready) return;
    setError(null);
    setDraft("");
    setTurn({ question, tools: [], verifying: false });
    const controller = new AbortController();
    abort.current = controller;
    const local: CopilotMessage = { id: `local-${Date.now()}`, role: "user", content: question, status: "complete", answer: null, createdAt: new Date().toISOString() };
    let accepted = false;
    try {
      const response = await fetch(`/api/copilot/conversations/${id}/messages`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, requestKey: crypto.randomUUID() }), signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? "Otázku se nepodařilo odeslat.");
      }
      accepted = true;
      setMessages((list) => [...list, local]);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        for (let at = buffer.indexOf("\n\n"); at >= 0; at = buffer.indexOf("\n\n")) {
          const chunk = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          if (!chunk.startsWith("data: ")) continue;
          const event = JSON.parse(chunk.slice(6)) as StreamEvent;
          if (event.type === "tool") setTurn((t) => t && { ...t, tools: [...t.tools.filter((x) => x.callId !== event.callId), event] });
          else if (event.type === "progress") setTurn((t) => t && { ...t, verifying: event.phase === "verifying" });
          else if (event.type === "answer") setMessages((list) => [...list, event.message]);
          else if (event.type === "error") setError(event.message);
        }
      }
    } catch (e) {
      if (controller.signal.aborted) {
        // The server stores the cancelled turn; show the same state without waiting for it.
        setMessages((list) => [...list, ...(accepted ? [] : [local]), { ...local, id: `${local.id}-a`, role: "assistant", content: "Odpověď byla zrušena.", status: "cancelled" }]);
      } else {
        setError((e as Error).message);
        if (!accepted) setDraft(question);
      }
    } finally {
      abort.current = null;
      setTurn(null);
      onChanged();
      input.current?.focus();
    }
  }

  const chips = [
    scope.project && { icon: FolderKanban, label: `Projekt: ${scope.project.name}`, href: `/projects/${scope.project.id}` },
    scope.request && { icon: History, label: `Požadavek: ${scope.request.name}${scope.comparison ? ` · porovnání ${formatDate(scope.comparison.createdAt)}` : ""}`, href: `/procurement/${scope.request.id}` },
    scope.document && { icon: FileText, label: `Dokument: ${scope.document.filename}${scope.document.supplier ? ` (${scope.document.supplier})` : ""}`, href: `/documents/${scope.document.id}` },
  ].filter(Boolean) as { icon: typeof FileText; label: string; href: string }[];

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 md:px-6">
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetTrigger asChild><Button variant="ghost" size="icon" className="-ms-2 lg:hidden" aria-label="Zobrazit konverzace"><PanelLeft aria-hidden="true" /></Button></SheetTrigger>
          <SheetContent side="left" className="w-72 gap-0 p-0 pt-10" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setSheet(false); }}>
            <SheetTitle className="sr-only">Konverzace</SheetTitle>
            {sidebar}
          </SheetContent>
        </Sheet>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-medium">{title ?? conversation.title}</h1>
          <div className="mt-1 flex flex-wrap gap-1.5" aria-label="Kontext konverzace">
            {chips.length === 0
              ? <span className="text-xs text-muted-foreground">Bez kontextu: Copilot se zeptá, kterého projektu se otázka týká.</span>
              : chips.map((chip) => (
                <Link key={chip.href} href={chip.href} className="inline-flex max-w-full items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground">
                  <chip.icon className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{chip.label}</span>
                </Link>
              ))}
          </div>
        </div>
        <Button variant="ghost" size="icon" aria-label="Smazat konverzaci" onClick={() => setDeleting(true)} disabled={!!turn}><Trash2 aria-hidden="true" /></Button>
        <ConfirmDialog open={deleting} onOpenChange={setDeleting} title="Smazat konverzaci?" description="Konverzace zmizí z historie. Data projektu se nemění." confirmLabel="Smazat konverzaci"
          onConfirm={async () => { await fetch(`/api/copilot/conversations/${id}`, { method: "DELETE" }).then((r) => { if (!r.ok) throw new Error(); }); onChanged(); router.push("/copilot"); }} />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6" aria-label="Průběh konverzace">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.length === 0 && !turn && <Suggestions scope={scope} disabled={!ready} onPick={ask} />}
          {messages.map((m) => m.role === "user" ? (
            <div key={m.id} className="flex justify-end"><p className="max-w-[85%] rounded-xl bg-primary-subtle px-3.5 py-2 text-sm whitespace-pre-wrap wrap-anywhere">{m.content}</p></div>
          ) : (
            <article key={m.id} aria-label="Odpověď Copilota" className="space-y-2 border-s-2 border-primary/40 ps-4">
              {m.status === "cancelled" ? <Status icon={CircleSlash} tone="neutral">Zrušeno</Status>
                : m.answer ? <AnswerView answer={m.answer} conversationId={id} onChoose={ask} disabled={!!turn || !ready} />
                : <p className="text-sm">{m.content}</p>}
            </article>
          ))}
          {turn && <Progress turn={turn} />}
          {error && <p role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{error}</p>}
          <div ref={end} />
        </div>
      </div>

      <div className="border-t bg-card px-4 py-3 md:px-6">
        <form className="mx-auto max-w-3xl" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
          {config && !ready && (
            <p role="status" className="mb-2 text-table text-warning">
              {config.misconfigured ? "Copilot je nakonfigurován chybně (AI_COPILOT_*). Odpovědi nejsou dostupné." : "Copilot není na tomto serveru zapnutý (AI_COPILOT_PROVIDER). Historii lze procházet, nové otázky ne."}
            </p>
          )}
          <label htmlFor="copilot-question" className="sr-only">Otázka pro Copilota</label>
          <div className="composer flex items-end gap-2 rounded-xl border border-input bg-control p-2 shadow-control focus-within:ring-2 focus-within:ring-ring">
            <Textarea id="copilot-question" ref={input} value={draft} maxLength={MAX_QUESTION} rows={2} disabled={!ready}
              placeholder="Zeptejte se na ceny, dodavatele, podmínky nebo chybějící údaje…" className="max-h-40 min-h-11 resize-none border-0 shadow-none focus-visible:ring-0"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(draft); } }} />
            {turn
              ? <Button type="button" variant="outline" size="icon-lg" aria-label="Zastavit odpověď" onClick={() => abort.current?.abort()}><Square className="fill-current" aria-hidden="true" /></Button>
              : <Button type="submit" size="icon-lg" aria-label="Odeslat otázku" disabled={!ready || !draft.trim()}><ArrowUp aria-hidden="true" /></Button>}
          </div>
          <p className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>Jen čte data projektu: nic neobjednává, neschvaluje ani nekontaktuje dodavatele. Částky pocházejí z výpočtů aplikace.</span>
            {config?.configured && <span>{config.scripted ? "Skriptovaný plánovač bez jazykového modelu" : `${config.provider} · ${config.model}`}</span>}
          </p>
        </form>
      </div>
    </>
  );
}

const ICON = { running: LoaderCircle, done: CircleCheck, error: CircleAlert, blocked: CircleSlash } as const;
const TONE = { running: "info", done: "success", error: "danger", blocked: "warning" } as const;

/** User-facing progress: which tools run and how long they took. Model text is shown only after verification. */
function Progress({ turn }: { turn: Turn }) {
  return (
    <div className="space-y-2">
      <div className="flex justify-end"><p className="max-w-[85%] rounded-xl bg-primary-subtle px-3.5 py-2 text-sm whitespace-pre-wrap wrap-anywhere">{turn.question}</p></div>
      <div role="status" aria-live="polite" className="space-y-1 rounded-lg border bg-card px-3 py-2">
        <p className="text-table font-medium">{turn.verifying ? "Ověřuji čísla a zdroje…" : "Zjišťuji z dat projektu…"}</p>
        <ul className="space-y-0.5">
          {turn.tools.filter((t) => t.tool !== "submit_answer").map((t) => (
            <li key={t.callId} className="flex items-center gap-2 text-table">
              <Status icon={ICON[t.state]} tone={TONE[t.state]} className={cn(t.state === "running" && "[&_svg]:animate-spin motion-reduce:[&_svg]:animate-none")}>{TOOL_LABEL[t.tool]?.cs ?? t.tool}</Status>
              {t.ms !== undefined && <span className="tabular text-xs text-muted-foreground">{t.ms} ms</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Suggestions({ scope, disabled, onPick }: { scope: ConversationScope; disabled: boolean; onPick: (q: string) => void }) {
  const questions = scope.request
    ? ["Který dodavatel má nejnižší ověřenou celkovou cenu?", "Jaká je nejlevnější kombinace dodavatelů?", "Jaká je nejlevnější varianta s nejvýše dvěma dodavateli?", "Které položky zdražily oproti předchozímu porovnání?", "Co chybí k úplnému porovnání?"]
    : scope.document
      ? ["Jaké jsou dodací podmínky?", "Jaká je splatnost faktur?", "Nabízí dodavatel množstevní slevy?"]
      : scope.project
        ? ["Jaký je stav porovnání v tomto projektu?", "Jaké jsou dodací podmínky dodavatelů?", "Co chybí k úplnému porovnání?"]
        : ["Jaký je stav mých projektů?", "Které projekty mají porovnání dodavatelů?"];
  return (
    <div className="mx-auto max-w-xl space-y-5 py-6 md:pt-14">
      <div>
        <MessagesSquare className="mb-4 size-10 rounded-xl bg-primary-subtle p-2 text-primary" aria-hidden="true" />
        <h2 className="text-xl">Na co se chcete zeptat?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Copilot odpovídá z ověřených výpočtů a dokumentů tohoto prostoru a každé číslo dokládá. Rozumí česky i anglicky.</p>
      </div>
      <ul className="grid gap-2">
        {questions.map((q) => <li key={q}><Button variant="outline" size="sm" className="h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal" disabled={disabled} onClick={() => onPick(q)}>{q}</Button></li>)}
      </ul>
    </div>
  );
}
