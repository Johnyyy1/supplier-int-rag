"use client";

import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleSlash, FileSearch, Lightbulb, ListChecks, MessageCircleQuestion, ShieldAlert, Timer } from "lucide-react";
import { useState } from "react";
import { Status } from "@/components/status";
import { Button } from "@/components/ui/button";
import type { AnswerCitation, AnswerClaim, AnswerTable, ClaimVerification, Language, Segment, VerifiedAnswer } from "@/lib/copilot/types";
import { cn } from "@/lib/utils";

/**
 * Renders a verified answer with predefined components only. Money and
 * quantities come from `facts` (copied by the server from tool results); the
 * model's text never carries them, and nothing here formats a number itself.
 */

type Tone = "success" | "warning" | "danger" | "neutral" | "info";

const T = {
  cs: {
    status: {
      answered: null,
      partial: { icon: CircleDashed, tone: "warning", label: "Částečná odpověď" },
      needs_clarification: { icon: MessageCircleQuestion, tone: "info", label: "Potřebuji upřesnění" },
      insufficient_evidence: { icon: CircleHelp, tone: "warning", label: "Nedostatek podkladů" },
      out_of_scope: { icon: CircleSlash, tone: "neutral", label: "Mimo rozsah Copilota" },
      limit_reached: { icon: Timer, tone: "warning", label: "Dosažen limit" },
      failed: { icon: CircleAlert, tone: "danger", label: "Odpověď selhala" },
    },
    verification: {
      verified_calculation: ["Ověřený výpočet", "success"],
      quote_verified: ["Citace ověřena", "success"],
      citation_resolved: ["Zdroj existuje", "info"],
      interpretation: ["Interpretace", "neutral"],
      recommendation: ["Doporučení", "neutral"],
    },
    claims: "Zjištění", assumptions: "Předpoklady", missing: "Chybějící informace", conflicts: "Rozpory ve zdrojích", next: "Další kroky",
    rejected: (n: number) => `Odstraněno při ověření (${n})`, rejectedHint: "Tyto části odpovědi modelu nebyly doloženy výsledky nástrojů ani zdroji, proto se nezobrazují jako fakta.",
    checks: (a: VerifiedAnswer) => [
      Object.keys(a.facts).length > 0 && `Hodnoty z výpočtů aplikace: ${Object.keys(a.facts).length}`,
      a.checks.numbers.checked > 0 && `Čísla v textu: ${a.checks.numbers.grounded}/${a.checks.numbers.checked} doložena`,
      a.checks.citations.checked > 0 && `Citace: ${a.checks.citations.valid}/${a.checks.citations.checked} platné`,
    ].filter(Boolean).join(" · "),
    ungrounded: "Odpověď nevychází z dat pracovního prostoru.",
    conditional: "podmíněně", lowerBound: "dolní mez",
    source: "Zdroj", loading: "Načítám zdroj…", unavailable: "Zdroj už není dostupný nebo k němu nemáte přístup.", truncated: "Zkráceno.",
    numbersInEvidence: "Čísla tvrzení se ve zdroji vyskytují (nejde o ověření významu).",
    snapshot: (p: AnswerTable["provenance"]) => `${p.transient ? "Přepočet uloženého porovnání" : "Uložené porovnání"} · stav k ${p.asOf} · ${p.currency} ${p.basis === "net" ? "bez DPH" : "s DPH"}`,
    authority: { authoritative: "uložený výsledek", derived: "deterministický přepočet", document: "hodnota z dokumentu" },
    citationStatus: { approved: "schválená podmínka", corrected: "opravená podmínka", proposed: "neověřený návrh", rejected: "zamítnutý návrh", changed: "změněno ve zdroji", original_document_evidence: "text dokumentu", historical_calculation_snapshot: "uložený výpočet" } as Record<string, string>,
    reason: { unknown_fact: "neznámá hodnota", unverified_amount: "neověřená částka", currency_mismatch: "nesouhlasí měna", unit_mismatch: "nesouhlasí jednotka", unsupported_number: "nedoložené číslo", no_tool_result: "chybí výsledek nástroje", no_valid_citation: "chybí platný zdroj", invalid_citation: "neplatná citace", irrelevant_value: "hodnota neodpovídá otázce" },
  },
  en: {
    status: {
      answered: null,
      partial: { icon: CircleDashed, tone: "warning", label: "Partial answer" },
      needs_clarification: { icon: MessageCircleQuestion, tone: "info", label: "Needs clarification" },
      insufficient_evidence: { icon: CircleHelp, tone: "warning", label: "Insufficient evidence" },
      out_of_scope: { icon: CircleSlash, tone: "neutral", label: "Outside the Copilot's scope" },
      limit_reached: { icon: Timer, tone: "warning", label: "Limit reached" },
      failed: { icon: CircleAlert, tone: "danger", label: "Answer failed" },
    },
    verification: {
      verified_calculation: ["Verified calculation", "success"],
      quote_verified: ["Quote verified", "success"],
      citation_resolved: ["Source exists", "info"],
      interpretation: ["Interpretation", "neutral"],
      recommendation: ["Recommendation", "neutral"],
    },
    claims: "Findings", assumptions: "Assumptions", missing: "Missing information", conflicts: "Conflicting sources", next: "Next steps",
    rejected: (n: number) => `Removed during verification (${n})`, rejectedHint: "These parts of the model's answer were not supported by tool results or sources, so they are not shown as facts.",
    checks: (a: VerifiedAnswer) => [
      Object.keys(a.facts).length > 0 && `Values from application calculations: ${Object.keys(a.facts).length}`,
      a.checks.numbers.checked > 0 && `Numbers in text: ${a.checks.numbers.grounded}/${a.checks.numbers.checked} grounded`,
      a.checks.citations.checked > 0 && `Citations: ${a.checks.citations.valid}/${a.checks.citations.checked} valid`,
    ].filter(Boolean).join(" · "),
    ungrounded: "This answer does not use workspace data.",
    conditional: "conditional", lowerBound: "lower bound",
    source: "Source", loading: "Loading source…", unavailable: "The source is no longer available or you cannot access it.", truncated: "Truncated.",
    numbersInEvidence: "The claim's numbers occur in the source (meaning is not verified).",
    snapshot: (p: AnswerTable["provenance"]) => `${p.transient ? "Recalculated stored comparison" : "Stored comparison"} · as of ${p.asOf} · ${p.currency} ${p.basis === "net" ? "excl. VAT" : "incl. VAT"}`,
    authority: { authoritative: "stored result", derived: "deterministic recalculation", document: "document value" },
    citationStatus: { approved: "approved term", corrected: "corrected term", proposed: "unreviewed proposal", rejected: "rejected proposal", changed: "changed at source", original_document_evidence: "document text", historical_calculation_snapshot: "stored calculation" } as Record<string, string>,
    reason: { unknown_fact: "unknown value", unverified_amount: "unverified amount", currency_mismatch: "currency mismatch", unit_mismatch: "unit mismatch", unsupported_number: "unsupported number", no_tool_result: "no tool result", no_valid_citation: "no valid source", invalid_citation: "invalid citation", irrelevant_value: "value does not answer the question" },
  },
} as const;

export function AnswerView({ answer, conversationId, onChoose, disabled, reveal = false }: { answer: VerifiedAnswer; conversationId: string; onChoose: (text: string) => void; disabled: boolean; reveal?: boolean }) {
  const t = T[answer.language];
  const status = t.status[answer.status];
  return (
    <div lang={answer.language} className={cn("space-y-4", reveal && "answer-reveal")}>
      {status && <Status icon={status.icon} tone={status.tone as Tone}>{status.label}</Status>}
      <p className="text-[14.5px] leading-relaxed text-pretty"><Segments segments={answer.summary} answer={answer} /></p>

      {answer.clarification && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{answer.clarification.question}</p>
          {answer.clarification.options.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {answer.clarification.options.map((option) => <Button key={option} variant="outline" size="sm" disabled={disabled} onClick={() => onChoose(option)}>{option}</Button>)}
            </div>
          )}
        </div>
      )}

      {answer.tables.map((table, i) => <ResultTable key={i} table={table} language={answer.language} />)}

      {answer.claims.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-table font-medium text-muted-foreground">{t.claims}</h3>
          <ol className="space-y-2">
            {answer.claims.map((claim, i) => <Claim key={i} claim={claim} answer={answer} conversationId={conversationId} citationOffset={answer.claims.slice(0, i).reduce((n, c) => n + c.citations.length, 0)} />)}
          </ol>
        </section>
      )}

      <List icon={CircleHelp} tone="text-warning" title={t.missing} items={answer.missingInformation} />
      <List icon={ShieldAlert} tone="text-warning" title={t.conflicts} items={answer.conflicts} />
      <List icon={ListChecks} tone="text-muted-foreground" title={t.assumptions} items={answer.assumptions} />
      <List icon={Lightbulb} tone="text-muted-foreground" title={t.next} items={answer.nextSteps} />

      {answer.rejected.length > 0 && (
        <details className="rounded-xl border border-dashed text-table">
          <summary className="cursor-pointer px-3 py-2 text-muted-foreground">{t.rejected(answer.rejected.length)}</summary>
          <div className="space-y-2 border-t px-3 py-2">
            <p className="text-muted-foreground">{t.rejectedHint}</p>
            <ul className="space-y-1">
              {answer.rejected.map((r, i) => <li key={i}><span className="font-medium">{t.reason[r.reason]}</span> · <s className="text-muted-foreground">{r.text}</s></li>)}
            </ul>
          </div>
        </details>
      )}

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {answer.ungrounded ? <span>{t.ungrounded}</span> : <span className="tabular">{t.checks(answer)}</span>}
      </p>
    </div>
  );
}

function Segments({ segments, answer }: { segments: Segment[]; answer: VerifiedAnswer }) {
  const t = T[answer.language];
  return segments.map((segment, i) => {
    if ("text" in segment) return <span key={i}>{segment.text}</span>;
    const fact = answer.facts[segment.fact];
    if (!fact) return <span key={i}>—</span>;
    return (
      <data key={i} value={fact.value} title={`${fact.label} · ${t.authority[fact.authority]}`}
        className={cn("tabular font-semibold whitespace-nowrap", fact.authority === "derived" && "underline decoration-dotted underline-offset-4")}>
        {fact.display}
        {fact.semantics?.calculation === "conditional" && <span className="ms-1 rounded bg-warning-subtle px-1 py-px text-[11px] font-medium text-warning">{t.conditional}</span>}
        {fact.semantics?.calculation === "lower_bound" && <span className="ms-1 rounded bg-hover px-1 py-px text-[11px] font-medium text-muted-foreground">{t.lowerBound}</span>}
      </data>
    );
  });
}

function Claim({ claim, answer, conversationId, citationOffset }: { claim: AnswerClaim; answer: VerifiedAnswer; conversationId: string; citationOffset: number }) {
  const t = T[answer.language];
  const [label, tone] = t.verification[claim.verification as ClaimVerification];
  const icon = tone === "success" ? CircleCheck : tone === "info" ? FileSearch : CircleDashed;
  return (
    <li className="rounded-xl bg-panel px-3.5 py-2.5 shadow-control">
      <p className="text-sm leading-relaxed"><Segments segments={claim.segments} answer={answer} /></p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Status icon={icon} tone={tone as Tone}>{label}</Status>
        {claim.numbersInEvidence && <span className="text-xs text-muted-foreground">{t.numbersInEvidence}</span>}
      </div>
      {claim.citations.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {claim.citations.map((citation, i) => <Citation key={i} n={citationOffset + i + 1} citation={citation} language={answer.language} conversationId={conversationId} />)}
        </div>
      )}
    </li>
  );
}

interface Preview { status: string; text: string; truncated: boolean }

/** Expandable evidence: the preview is fetched live and re-authorized, never taken from the stored answer. */
function Citation({ n, citation, language, conversationId }: { n: number; citation: AnswerCitation; language: Language; conversationId: string }) {
  const t = T[language];
  const [state, setState] = useState<{ preview?: Preview; error?: boolean; loading?: boolean }>({});
  async function load(open: boolean) {
    if (!open || state.preview || state.loading) return;
    setState({ loading: true });
    try {
      const response = await fetch(`/api/copilot/conversations/${conversationId}/citation`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: citation.source }) });
      if (!response.ok) throw new Error();
      setState({ preview: await response.json() });
    } catch {
      setState({ error: true });
    }
  }
  return (
    <details className="group rounded-lg text-table open:bg-hover/60" onToggle={(e) => load(e.currentTarget.open)}>
      <summary className="row flex cursor-pointer list-none items-baseline gap-2 rounded-lg px-2 py-1.5 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="tabular inline-grid h-5 min-w-5 shrink-0 place-items-center rounded-md bg-primary-subtle px-1 text-[11px] font-semibold text-primary"><span className="sr-only">[</span>{n}<span className="sr-only">]</span></span>
        <span className="min-w-0 flex-1 wrap-anywhere">{citation.label}</span>
        <span className={cn("shrink-0 text-xs", citation.status === "proposed" ? "text-warning" : "text-muted-foreground")}>{t.citationStatus[citation.status] ?? citation.status}</span>
      </summary>
      <div className="materialize space-y-1.5 px-2.5 pt-1 pb-2.5">
        {citation.quote && <blockquote className="border-s-2 border-primary/50 ps-2.5 italic">„{citation.quote}“</blockquote>}
        {state.loading && <p role="status" className="text-muted-foreground">{t.loading}</p>}
        {state.error && <p role="alert" className="text-destructive">{t.unavailable}</p>}
        {state.preview && (
          <>
            <p className="text-xs text-muted-foreground">{t.source} · {t.citationStatus[state.preview.status] ?? state.preview.status}</p>
            <pre className="max-h-56 overflow-auto rounded-lg bg-panel p-2.5 font-sans text-table whitespace-pre-wrap shadow-control">{state.preview.text}</pre>
            {state.preview.truncated && <p className="text-xs text-muted-foreground">{t.truncated}</p>}
          </>
        )}
      </div>
    </details>
  );
}

const th = "px-3 py-2 text-left font-medium whitespace-nowrap";
const numeric = (cell: string | undefined) => !!cell && /^[−+-]?\d/.test(cell);

function ResultTable({ table, language }: { table: AnswerTable; language: Language }) {
  const t = T[language];
  return (
    <section className="overflow-hidden rounded-xl bg-panel shadow-control">
      <div className="overflow-x-auto">
        <table className="w-full text-table">
          <caption className="px-3 pt-3 pb-1 text-left">
            <span className="block text-sm font-medium">{table.title}</span>
            <span className="tabular block text-xs text-muted-foreground">{t.snapshot(table.provenance)}</span>
          </caption>
          <thead className="bg-hover/70 text-xs text-muted-foreground"><tr>{table.columns.map((c, i) => <th key={i} scope="col" className={cn(th, i > 0 && numeric(table.rows[0]?.cells[i]) && "text-right")}>{c}</th>)}</tr></thead>
          <tbody className="divide-y">
            {table.rows.map((row, r) => (
              <tr key={r} className={cn(row.tone === "muted" && "text-muted-foreground", row.tone === "total" && "bg-hover/50 font-semibold", row.tone === "warning" && "text-warning")}>
                {row.cells.map((cell, c) => c === 0
                  ? <th key={c} scope="row" className="px-3 py-2 text-left font-normal">{cell}</th>
                  : <td key={c} className={cn("px-3 py-2", numeric(cell) && "num text-right whitespace-nowrap")}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.notes.length > 0 && <ul className="space-y-0.5 border-t px-3 py-2 text-xs text-muted-foreground">{table.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>}
    </section>
  );
}

function List({ icon: Icon, tone, title, items }: { icon: typeof CircleHelp; tone: string; title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-1">
      <h3 className="flex items-center gap-1.5 text-table font-medium"><Icon className={cn("size-3.5", tone)} aria-hidden="true" />{title}</h3>
      <ul className="list-disc space-y-0.5 ps-5 text-sm text-pretty marker:text-muted-foreground">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </section>
  );
}
