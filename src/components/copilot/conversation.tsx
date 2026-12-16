"use client";

import { ArrowUp, CircleAlert, CircleCheck, CircleSlash, LoaderCircle, MessagesSquare, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StateMessage } from "@/components/state-message";
import { Status } from "@/components/status";
import { PillBeam } from "@/components/ui/beam";
import { Button } from "@/components/ui/button";
import { CopilotAvatar } from "@/components/ui/copilot-avatar";
import { IconSwap } from "@/components/ui/icon-swap";
import { ToolGlow } from "@/components/ui/tool-glow";
import { TOOL_LABEL, type ConversationScope, type ConversationSummary, type CopilotMessage, type StreamEvent } from "@/lib/copilot/types";
import { useApi } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import { AnswerView } from "./answer-view";

export interface CopilotConfig { configured: boolean; misconfigured?: boolean; provider?: string; model?: string; dataBoundary?: string; scripted?: boolean }
export interface ListResponse { conversations: ConversationSummary[]; copilot: CopilotConfig }
export interface Detail { conversation: ConversationSummary; scope: ConversationScope; messages: CopilotMessage[] }
interface Turn { question: string; tools: Extract<StreamEvent, { type: "tool" }>[]; verifying: boolean }

const MAX_QUESTION = 2000;

/**
 * One Copilot conversation: the full page and the contextual dock render the same component.
 * Every number and citation comes from the server's verified answer; this file only presents it.
 */
export function Conversation({
  id,
  config,
  onChanged,
  variant = "page",
  header,
}: {
  id: string;
  config: CopilotConfig | null;
  onChanged: () => void;
  variant?: "page" | "dock";
  /** Rendered above the thread once the conversation has loaded. */
  header?: (detail: Detail, busy: boolean) => ReactNode;
}) {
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
  // Answers that arrived in this session get the reveal; history renders at rest.
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length, turn?.tools.length]);
  useEffect(() => () => abort.current?.abort(), []);

  if (detail.loading && !detail.data) return <ThreadSkeleton />;
  if (!detail.data)
    return (
      <StateMessage icon={MessagesSquare} title={detail.error?.status === 404 ? "Konverzaci jsme nenašli" : "Konverzaci se nepodařilo načíst"} description={detail.error?.message ?? ""} className="flex-1 justify-center">
        <Button asChild><Link href="/copilot">Nová konverzace</Link></Button>
      </StateMessage>
    );

  const { scope } = detail.data;
  const ready = config?.configured === true;
  const dock = variant === "dock";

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
          else if (event.type === "answer") {
            setArrived((set) => new Set(set).add(event.message.id));
            setMessages((list) => [...list, event.message]);
          } else if (event.type === "error") setError(event.message);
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {header?.(detail.data, !!turn)}
      <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,#000_calc(100%-8rem),transparent_calc(100%-3.5rem))]", dock ? "px-3.5 pt-2 pb-36" : "px-4 pt-4 pb-40 md:px-8")} aria-label="Průběh konverzace">
        <div className={cn("mx-auto space-y-6", dock ? "max-w-none" : "max-w-3xl")}>
          {messages.length === 0 && !turn && <Suggestions scope={scope} disabled={!ready} onPick={ask} compact={dock} />}
          {messages.map((m) => m.role === "user" ? (
            <UserBubble key={m.id}>{m.content}</UserBubble>
          ) : (
            <article key={m.id} aria-label="Odpověď Copilota" className="flex gap-3">
              <CopilotAvatar size={28} interactive={false} />
              <div className="min-w-0 flex-1 pt-0.5">
                {m.status === "cancelled" ? <Status icon={CircleSlash} tone="neutral">Zrušeno</Status>
                  : m.answer ? <AnswerView answer={m.answer} conversationId={id} onChoose={ask} disabled={!!turn || !ready} reveal={arrived.has(m.id)} />
                  : <p className="text-sm">{m.content}</p>}
              </div>
            </article>
          ))}
          {turn && <Progress turn={turn} />}
          {error && <p role="alert" className="flex gap-2 rounded-xl bg-destructive-subtle p-3 text-sm text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{error}</p>}
          <div ref={end} />
        </div>
      </div>

      {/* The mask fades the transcript out under the floating composer so the disclaimer never overlaps text. */}
      <Composer
        material={dock ? "solid" : "glass"}
        className={dock ? "inset-x-3 bottom-3" : "inset-x-4 bottom-4 md:inset-x-8"}
        draft={draft}
        setDraft={setDraft}
        input={input}
        busy={!!turn}
        ready={ready}
        config={config}
        onSubmit={() => ask(draft)}
        onStop={() => abort.current?.abort()}
      />
    </div>
  );
}

function UserBubble({ children }: { children: ReactNode }) {
  return <div className="flex justify-end"><p className="max-w-[85%] rounded-[18px] rounded-br-md bg-hover px-3.5 py-2 text-sm whitespace-pre-wrap wrap-anywhere">{children}</p></div>;
}

/** Floating composer: PillBeam idles around it and keeps travelling while the Copilot works; hover rests it, focus becomes a calm ring. */
function Composer({ material, className, draft, setDraft, input, busy, ready, config, onSubmit, onStop }: {
  material: "glass" | "solid";
  className?: string;
  draft: string;
  setDraft: (value: string) => void;
  input: React.RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  ready: boolean;
  config: CopilotConfig | null;
  onSubmit: () => void;
  onStop: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  return (
    <form className={cn("absolute z-10", className)} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <div className="mx-auto max-w-3xl">
        {config && !ready && (
          <p role="status" className="mb-2 rounded-xl bg-warning-subtle px-3 py-2 text-table text-warning">
            {config.misconfigured ? "Copilot je nakonfigurován chybně (AI_COPILOT_*). Odpovědi nejsou dostupné." : "Copilot není na tomto serveru zapnutý (AI_COPILOT_PROVIDER). Historii lze procházet, nové otázky ne."}
          </p>
        )}
        <label htmlFor="copilot-question" className="sr-only">Otázka pro Copilota</label>
        {/* The beam travels while the Copilot works, and idles around a ready composer until the pointer rests on it. */}
        <PillBeam active={busy || (ready && !hovered)} focused={focused} className="rounded-[26px]"
          onPointerEnter={(e) => { if (e.pointerType === "mouse") setHovered(true); }} onPointerLeave={() => setHovered(false)}>
          <div className={cn("flex items-end gap-2 rounded-[26px] py-1.5 ps-4 pe-1.5", material === "glass" ? "glass" : "solid")}>
            <textarea id="copilot-question" ref={input} value={draft} maxLength={MAX_QUESTION} rows={1} disabled={!ready}
              placeholder="Zeptejte se na ceny, dodavatele nebo podmínky…"
              className="field-sizing-content max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent py-2.5 text-[15px] leading-5 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm"
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit(); } }} />
            {busy
              ? <button type="button" aria-label="Zastavit odpověď" onClick={onStop} className="press grid size-10 shrink-0 place-items-center rounded-full bg-foreground text-background outline-none focus-visible:ring-2 focus-visible:ring-ring"><IconSwap state="stop"><Square className="size-3.5 fill-current" aria-hidden="true" /></IconSwap></button>
              : <button type="submit" aria-label="Odeslat otázku" disabled={!ready || !draft.trim()} className="press grid size-10 shrink-0 place-items-center rounded-full bg-foreground text-background outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35"><IconSwap state="send"><ArrowUp className="size-4" aria-hidden="true" /></IconSwap></button>}
          </div>
        </PillBeam>
        <p className="mt-1.5 px-3 text-center text-[11px] leading-snug text-muted-foreground text-pretty">
          Jen čte data: nic neobjednává ani neschvaluje. Částky pocházejí z ověřených výpočtů aplikace.
          {config?.configured && <span className="max-sm:hidden"> · {config.scripted ? "Skriptovaný plánovač bez jazykového modelu" : `${config.provider} · ${config.model}`}</span>}
        </p>
      </div>
    </form>
  );
}

const ICON = { running: LoaderCircle, done: CircleCheck, error: CircleAlert, blocked: CircleSlash } as const;
const TONE = { running: "info", done: "success", error: "danger", blocked: "warning" } as const;

/** User-facing progress: which tools run and how long they took. Model text is shown only after verification. */
function Progress({ turn }: { turn: Turn }) {
  const tools = turn.tools.filter((t) => t.tool !== "submit_answer");
  return (
    <div className="space-y-4">
      <UserBubble>{turn.question}</UserBubble>
      <div className="flex gap-3">
        <CopilotAvatar size={28} state="working" interactive={false} />
        <div role="status" aria-live="polite" className="min-w-0 flex-1 space-y-2 pt-0.5">
          <ToolGlow active className="inline-flex">
            <span className="inline-flex h-8 items-center gap-2 rounded-full bg-panel px-3 text-[13px] font-medium shadow-control">
              <LoaderCircle className="spin size-3.5 text-primary" aria-hidden="true" />
              {turn.verifying ? "Ověřuji čísla a zdroje…" : "Zjišťuji z dat projektu…"}
            </span>
          </ToolGlow>
          {tools.length > 0 && (
            <ol className="space-y-1 border-s border-border ps-3">
              {tools.map((t) => (
                <li key={t.callId} className="fade-in flex items-center gap-2 text-table">
                  <Status icon={ICON[t.state]} tone={TONE[t.state]} className={cn(t.state === "running" && "[&_svg]:animate-spin motion-reduce:[&_svg]:animate-none")}>{TOOL_LABEL[t.tool]?.cs ?? t.tool}</Status>
                  {t.ms !== undefined && <span className="tabular text-xs text-muted-foreground">{t.ms} ms</span>}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function Suggestions({ scope, disabled, onPick, compact }: { scope: ConversationScope; disabled: boolean; onPick: (q: string) => void; compact?: boolean }) {
  const questions = scope.request
    ? ["Který dodavatel má nejnižší ověřenou celkovou cenu?", "Jaká je nejlevnější kombinace dodavatelů?", "Jaká je nejlevnější varianta s nejvýše dvěma dodavateli?", "Které položky zdražily oproti předchozímu porovnání?", "Co chybí k úplnému porovnání?"]
    : scope.document
      ? ["Jaké jsou dodací podmínky?", "Jaká je splatnost faktur?", "Nabízí dodavatel množstevní slevy?"]
      : scope.project
        ? ["Jaký je stav porovnání v tomto projektu?", "Jaké jsou dodací podmínky dodavatelů?", "Co chybí k úplnému porovnání?"]
        : ["Jaký je stav mých projektů?", "Které projekty mají porovnání dodavatelů?"];
  return (
    <div className={cn("space-y-4", compact ? "py-3" : "py-8")}>
      <div className="flex items-center gap-3">
        <CopilotAvatar size={compact ? 36 : 44} />
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Na co se chcete zeptat?</h2>
          <p className="mt-0.5 text-sm text-muted-foreground text-pretty">Odpovídám z ověřených výpočtů a dokumentů tohoto prostoru a každé číslo doložím. Rozumím česky i anglicky.</p>
        </div>
      </div>
      <ul className={cn("grid gap-1.5", !compact && "sm:grid-cols-2")}>
        {questions.map((q, i) => (
          <li key={q} className="rise-in" style={{ "--d": `${60 + i * 40}ms` } as React.CSSProperties}>
            <button type="button" disabled={disabled} onClick={() => onPick(q)}
              className="press solid flex min-h-11 w-full items-center rounded-xl px-3.5 py-2 text-left text-[13px] font-medium outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThreadSkeleton() {
  return (
    <div role="status" aria-label="Načítám konverzaci" className="flex-1 space-y-6 p-4 md:p-8">
      <div className="ms-auto h-9 w-2/5 skeleton rounded-2xl" />
      <div className="flex gap-3"><div className="size-7 skeleton rounded-lg" /><div className="flex-1 space-y-2"><div className="h-4 w-4/5 skeleton rounded" /><div className="h-4 w-3/5 skeleton rounded" /><div className="h-24 skeleton rounded-xl" /></div></div>
    </div>
  );
}
