"use client";

import { AlertTriangle, ArrowRight, CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleSlash, FileText, Keyboard, Search, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useShell } from "@/components/app/shell-context";
import { formatDecimal } from "@/components/records/extraction-ui";
import { Status } from "@/components/status";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { BasisTag, MoneyFigure, type MoneyBasis } from "@/components/ui/money";
import { SectionHeader } from "@/components/ui/section-header";
import { TYPE_LABEL, type TermType } from "@/lib/commercial/terms";
import { formatDate } from "@/lib/format";
import type { Amount, ComparisonResult, EngineInput, LineOption, LineResult, ScenarioResult } from "@/lib/procurement/terms";
import { cn } from "@/lib/utils";

export interface ComparisonDetail {
  comparison: { id: string; inputHash: string; createdAt: string; createdBy: string; input: EngineInput; result: ComparisonResult; diagnostics: Record<string, unknown> };
  freshness: { requestChanged: boolean; dataChanged: boolean; dateChanged: boolean };
}

const STATUS = {
  optimal: { icon: CircleCheck, tone: "success", label: "Optimální" },
  feasible_not_proven_optimal: { icon: CircleDashed, tone: "warning", label: "Přípustné, optimalita neprokázána" },
  infeasible: { icon: CircleSlash, tone: "danger", label: "Neproveditelné" },
  insufficient_information: { icon: CircleHelp, tone: "warning", label: "Chybí údaje" },
  timeout: { icon: CircleAlert, tone: "warning", label: "Vypršel limit" },
} as const;
const CATEGORY = {
  complete: { tone: "success", label: "Úplná" },
  complete_unknown_terms: { tone: "warning", label: "Úplná, neznámé podmínky" },
  partial: { tone: "warning", label: "Částečná" },
  below_minimum: { tone: "danger", label: "Pod minimem" },
  ineligible: { tone: "neutral", label: "Nezpůsobilá" },
} as const;

// Display only: every value is a string the engine produced; nothing here adds, rounds or converts money.
export const money = (value: string | null | undefined, currency: string) => (value == null ? "—" : `${formatDecimal(value, 2)} ${currency}`);
const amount = (a: Amount, currency: string) => (a.state === "known" ? money(a.value, currency) : "neznámé");
const basisOf = (verification: "verified" | "conditional" | null): MoneyBasis | undefined => (verification === "verified" ? "verified" : verification === "conditional" ? "conditional" : undefined);

const th = "px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap text-muted-foreground";
const td = "px-3 py-2.5 align-top";
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

export function ComparisonView({ detail }: { detail: ComparisonDetail }) {
  const { result, input } = detail.comparison;
  const cur = result.currency;
  const basis = result.priceBasis === "net" ? "bez DPH" : "s DPH";
  const recommended = result.scenarios.find((s) => s.id === result.summary.recommendedScenarioId) ?? null;
  const [scenarioId, setScenarioId] = useState(result.summary.recommendedScenarioId ?? result.scenarios[0]?.id);
  const scenario = result.scenarios.find((s) => s.id === scenarioId) ?? result.scenarios[0];
  const supplierName = useMemo(() => new Map(input.offers.map((o) => [o.supplierId, o.supplierName])), [input.offers]);
  // One stable colour per supplier across the summary, allocation and matrix.
  const colour = useMemo(() => new Map(result.suppliers.map((s, i) => [s.supplierId, SERIES[i % SERIES.length]])), [result.suppliers]);
  const f = detail.freshness;
  const stale = [f.requestChanged && "požadavek má novější verzi", f.dataChanged && "nabídky, kontrola, párování nebo podmínky se od výpočtu změnily", f.dateChanged && `bylo spočítáno ${formatDate(result.asOf)} (platnost nabídek se mohla změnit)`].filter(Boolean);

  return (
    <div className="space-y-4">
      {stale.length > 0 && (
        <p role="status" className="flex gap-2.5 rounded-xl bg-warning-subtle px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Toto porovnání je uložené a nemění se: {stale.join("; ")}. Pro aktuální výsledek spusťte porovnání znovu.</span>
        </p>
      )}

      <Decision detail={detail} recommended={recommended} colour={colour} supplierName={supplierName} />

      <section aria-labelledby="scenarios-heading" className="card overflow-hidden">
        <SectionHeader id="scenarios-heading" title="Scénáře nákupu" meta="Vyberte scénář pro rozpis nákupu. Dolní mez je odhad, nikoli nabídka." />
        <div className="overflow-x-auto border-t">
          <table className="w-full min-w-[820px] text-table">
            <thead className="bg-hover/60"><tr>
              <th scope="col" className={cn(th, "ps-4 sm:ps-5")}>Scénář</th><th scope="col" className={th}>Výsledek</th><th scope="col" className={`${th} text-right`}>Celkem</th><th scope="col" className={`${th} text-right`}>Zboží</th>
              <th scope="col" className={`${th} text-right`}>Doprava</th><th scope="col" className={`${th} text-right`}>Poplatky</th><th scope="col" className={th}>Dodavatelé</th><th scope="col" className={`${th} pe-4 text-right sm:pe-5`}>Dolní mez</th>
            </tr></thead>
            <tbody className="divide-y">
              {result.scenarios.map((s) => <ScenarioRow key={s.id} s={s} cur={cur} active={s.id === scenario?.id} recommended={s.id === recommended?.id} onSelect={() => setScenarioId(s.id)} supplierName={supplierName} />)}
            </tbody>
          </table>
        </div>
      </section>

      {scenario && <Allocation scenario={scenario} result={result} supplierName={supplierName} colour={colour} />}

      {result.savings.length > 0 && <Savings result={result} />}

      <Matrix detail={detail} basis={basis} />

      <section aria-labelledby="suppliers-heading" className="card overflow-hidden">
        <SectionHeader id="suppliers-heading" title="Dodavatelé jako celek" meta="Částečné nabídky se neřadí spolu s úplnými; jejich součet nepokrývá celý požadavek." />
        <div role="group" aria-labelledby="suppliers-heading" tabIndex={0} className="overflow-x-auto border-t focus-visible:-outline-offset-2">
          <table className="w-full min-w-[860px] text-table">
            <thead className="bg-hover/60"><tr>
              <th scope="col" className={cn(th, "ps-4 sm:ps-5")}>Pořadí</th><th scope="col" className={th}>Dodavatel</th><th scope="col" className={th}>Nabídka</th><th scope="col" className={th}>Pokrytí</th>
              <th scope="col" className={`${th} text-right`}>Zboží</th><th scope="col" className={`${th} text-right`}>Doprava</th><th scope="col" className={`${th} text-right`}>Poplatek</th><th scope="col" className={`${th} pe-4 text-right sm:pe-5`}>Celkem</th>
            </tr></thead>
            <tbody className="divide-y">
              {result.suppliers.map((s) => {
                const c = CATEGORY[s.category];
                return (
                  <tr key={s.offerId} className="row hover:bg-hover/50">
                    <td className={cn(td, "num ps-4 sm:ps-5")}>{s.rank ?? "—"}</td>
                    <td className={td}>
                      <span className="flex items-center gap-2 font-medium"><span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: colour.get(s.supplierId) }} />{s.supplierName}</span>
                      <span className="block max-w-56 truncate text-xs text-muted-foreground" title={s.filename}>{s.filename}</span>
                    </td>
                    <td className={td}><Status icon={s.category === "complete" ? CircleCheck : s.category === "ineligible" ? CircleSlash : CircleHelp} tone={c.tone}>{c.label}</Status></td>
                    <td className={`${td} tabular`}>{s.coveredLineIds.length} / {result.lines.length}
                      <progress aria-label={`Pokrytí · ${s.supplierName}`} className="meter mt-1.5 block w-20" max={result.lines.length || 1} value={s.coveredLineIds.length} />{s.missingLineIds.length > 0 && <span className="block text-xs text-muted-foreground">chybí {s.missingLineIds.length}</span>}</td>
                    <td className={`${td} num text-right`}>{amount(s.goods, cur)}</td>
                    <td className={`${td} num text-right`}>{amount(s.delivery, cur)}</td>
                    <td className={`${td} num text-right`}>{amount(s.orderFee, cur)}</td>
                    <td className={`${td} num pe-4 text-right font-semibold sm:pe-5`}>{amount(s.total, cur)}{s.total.state === "unknown" && s.knownTotal && <span className="block text-xs font-normal text-muted-foreground">známá část {money(s.knownTotal, cur)}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <CommercialImpact result={result} input={input} />

      {result.missing.length > 0 && (
        <details className="card group overflow-hidden">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <CircleHelp className="size-4 text-warning" aria-hidden="true" />Chybějící obchodní údaje ({result.missing.length})
            <ArrowRight className="ms-auto size-4 text-muted-foreground transition-transform duration-(--dur-hover) group-open:rotate-90" aria-hidden="true" />
          </summary>
          <ul className="divide-y border-t">
            {result.missing.map((m, i) => (
              <li key={i} className="flex gap-3 px-5 py-2.5 text-sm">
                <span className={`w-32 shrink-0 text-xs font-medium ${m.impact === "info" ? "text-muted-foreground" : "text-warning"}`}>{m.impact === "price" ? "ovlivní cenu" : m.impact === "feasibility" ? "ovlivní proveditelnost" : "informace"}</span>
                <span className="min-w-0"><span className="text-muted-foreground">{input.offers.find((o) => o.id === m.offerId)?.supplierName}: </span>{m.message}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <details className="card group overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          Předpoklady výpočtu a reprodukovatelnost
          <ArrowRight className="ms-auto size-4 text-muted-foreground transition-transform duration-(--dur-hover) group-open:rotate-90" aria-hidden="true" />
        </summary>
        <div className="space-y-2 border-t px-5 py-4 text-sm">
          <ul className="list-disc space-y-1 ps-5">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          <p className="num text-xs break-all text-muted-foreground">Politika {input.policy} · řešič {input.solver.version} · otisk vstupu {detail.comparison.inputHash} · spočítal {detail.comparison.createdBy} {new Date(detail.comparison.createdAt).toLocaleString("cs-CZ")} · {String(detail.comparison.diagnostics.elapsedMs ?? "?")} ms</p>
        </div>
      </details>
    </div>
  );
}

/* ── Decision summary (Glass Workspace concept) ─────────────────────────────────────────── */

function Decision({ detail, recommended, colour, supplierName }: { detail: ComparisonDetail; recommended: ScenarioResult | null; colour: Map<string, string>; supplierName: Map<string, string> }) {
  const { result, input } = detail.comparison;
  const { setCopilotOpen } = useShell();
  const cur = result.currency;
  const S = result.summary.status ? STATUS[result.summary.status] : null;
  const savings = recommended ? result.savings.filter((s) => s.scenarioId === recommended.id && s.available && s.absolute !== null) : [];
  const lowerBound = recommended?.optimistic && (!recommended.totals || recommended.optimistic.total !== recommended.totals.total) ? recommended.optimistic : null;
  return (
    <section aria-labelledby="summary-heading" className="card overflow-hidden">
      <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-10">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h3 id="summary-heading" className="text-[13px] font-medium text-muted-foreground">{recommended ? "Doporučený nákup" : "Shrnutí porovnání"}</h3>
            {S && <Status icon={S.icon} tone={S.tone}>{S.label}</Status>}
          </div>
          {recommended && (
            <div className="space-y-1.5">
              <MoneyFigure value={money(recommended.totals?.total, cur)} basis={recommended.totals ? basisOf(recommended.verification) : "missing"} size="xl" />
              <p className="text-table text-muted-foreground">{recommended.label} · {recommended.supplierIds.length} {recommended.supplierIds.length === 1 ? "dodavatel" : recommended.supplierIds.length < 5 ? "dodavatelé" : "dodavatelů"} · {cur}, {result.priceBasis === "net" ? "bez DPH" : "s DPH"} · k {formatDate(result.asOf)}</p>
            </div>
          )}
          <p className="text-[15px] leading-snug font-medium text-pretty">{result.summary.headline}</p>
          {(savings.length > 0 || lowerBound) && (
            <ul className="space-y-2">
              {savings.map((s) => (
                <li key={s.baseline} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                  <span className={cn("tabular font-semibold", s.conditional ? "text-foreground" : "text-success")}>{money(s.absolute, cur)}{s.percent !== null && ` (${formatDecimal(s.percent, 2)} %)`}</span>
                  <span className="text-muted-foreground">{s.conditional ? "odhad úspory" : "úspora"} proti: {s.label}</span>
                  <BasisTag basis={s.conditional ? "conditional" : "verified"}>{s.conditional ? "Podmíněně, není zaručeno" : "Ověřeno"}</BasisTag>
                </li>
              ))}
              {lowerBound && (
                <li className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                  <span className="tabular font-semibold text-muted-foreground">{money(lowerBound.total, cur)}</span>
                  <span className="text-muted-foreground">nejnižší možná cena, kdyby neznámé náklady byly nulové</span>
                  <BasisTag basis="lower_bound" />
                </li>
              )}
            </ul>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => setCopilotOpen(true)}><Sparkles aria-hidden="true" />Vysvětlit s Copilotem</Button>
            <Button asChild variant="ghost" size="sm"><a href="#allocation-heading">Rozpis nákupu<ArrowRight className="nudge" aria-hidden="true" /></a></Button>
          </div>
        </div>
        {recommended && recommended.allocation.length > 0 && <AllocationSummary scenario={recommended} colour={colour} supplierName={supplierName} total={result.lines.length} />}
        {!recommended && input.offers.length > 0 && (
          <p className="self-center rounded-xl bg-hover/70 p-4 text-sm text-muted-foreground">Bez doporučení: žádný scénář nemá úplné a ověřitelné údaje. Níže je přehled toho, co chybí.</p>
        )}
      </div>
      {result.summary.warnings.length > 0 && (
        <ul className="space-y-1.5 border-t bg-warning-subtle/60 px-5 py-3 sm:px-6">
          {result.summary.warnings.map((w) => <li key={w} className="flex gap-2 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" /><span>{w}</span></li>)}
        </ul>
      )}
    </section>
  );
}

/** Who supplies what, by number of request lines: deliberately no client-side money sums. */
function AllocationSummary({ scenario, colour, supplierName, total }: { scenario: ScenarioResult; colour: Map<string, string>; supplierName: Map<string, string>; total: number }) {
  const groups = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of scenario.allocation) map.set(a.supplierId, (map.get(a.supplierId) ?? 0) + 1);
    return [...map].sort((a, b) => b[1] - a[1]);
  }, [scenario.allocation]);
  return (
    <div className="min-w-0 self-center">
      <p className="mb-3 text-[13px] font-medium text-muted-foreground">Rozdělení nákupu</p>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {groups.map(([id, lines], i) => <span key={id} className="grow-x h-full rounded-[2px] first:rounded-s-full last:rounded-e-full" style={{ width: `${(lines / scenario.allocation.length) * 100}%`, background: colour.get(id), "--d": `${i * 70}ms` } as React.CSSProperties} />)}
      </div>
      <ul className="mt-4 divide-y" aria-label="Dodavatelé v doporučeném nákupu">
        {groups.map(([id, lines]) => (
          <li key={id} className="flex items-center gap-3 py-2.5">
            <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: colour.get(id) }} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{supplierName.get(id) ?? id}</span>
            <span className="tabular text-table text-muted-foreground">{lines} z {total} položek</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── Scenarios ───────────────────────────────────────────────────────────────────────────── */

function ScenarioRow({ s, cur, active, recommended, onSelect, supplierName }: { s: ScenarioResult; cur: string; active: boolean; recommended: boolean; onSelect: () => void; supplierName: Map<string, string> }) {
  const st = STATUS[s.status];
  return (
    <tr className={cn("row", active ? "bg-selected" : "hover:bg-hover/50")}>
      <th scope="row" className="relative py-2.5 ps-4 pe-3 text-left align-top font-normal sm:ps-5">
        {active && <span aria-hidden className="absolute inset-y-1.5 start-0 w-[3px] rounded-e-full bg-primary" />}
        <button type="button" onClick={onSelect} aria-pressed={active} className="flex items-start gap-2 rounded text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span aria-hidden className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border", active ? "border-primary bg-primary" : "border-border-strong")}>{active && <span className="size-1.5 rounded-full bg-primary-foreground" />}</span>
          <span>{s.label}{recommended && <span className="ms-2 rounded-full bg-primary-subtle px-1.5 py-px text-[11px] font-medium text-primary">doporučeno</span>}</span>
        </button>
        <details className="mt-1 ms-6 max-w-80 text-xs text-muted-foreground">
          <summary className="cursor-pointer hover:text-foreground">Zdůvodnění</summary>
          <p className="mt-1 text-pretty">{s.explanation}</p>
        </details>
      </th>
      <td className={td}>
        <Status icon={st.icon} tone={st.tone}>{st.label}</Status>
        {s.verification && <span className="mt-0.5 block"><BasisTag basis={s.verification === "verified" ? "verified" : "conditional"}>{s.verification === "verified" ? "ověřeno" : "podmíněné"}</BasisTag></span>}
      </td>
      <td className={`${td} num text-right font-semibold whitespace-nowrap`}>{money(s.totals?.total, cur)}</td>
      <td className={`${td} num text-right whitespace-nowrap`}>{money(s.totals?.goods, cur)}</td>
      <td className={`${td} num text-right whitespace-nowrap`}>{money(s.totals?.delivery, cur)}</td>
      <td className={`${td} num text-right whitespace-nowrap`}>{money(s.totals?.fees, cur)}</td>
      <td className={td}>{s.supplierIds.map((id) => supplierName.get(id) ?? id).join(", ") || "—"}</td>
      <td className={`${td} num pe-4 text-right text-muted-foreground sm:pe-5`}>{s.optimistic && (!s.totals || s.optimistic.total !== s.totals.total) ? money(s.optimistic.total, cur) : "—"}</td>
    </tr>
  );
}

function Allocation({ scenario, result, supplierName, colour }: { scenario: ScenarioResult; result: ComparisonResult; supplierName: Map<string, string>; colour: Map<string, string> }) {
  const cur = result.currency;
  const lines = new Map(result.lines.map((l) => [l.requestLineId, l]));
  return (
    <section aria-labelledby="allocation-heading" className="card overflow-hidden">
      <SectionHeader id="allocation-heading" title={<>Nákupní alokace: {scenario.label}</>} meta={scenario.verification === "conditional" ? "Podmíněný výsledek: závisí na údajích, které v nabídkách chybí." : undefined}>
        {scenario.verification && <BasisTag basis={scenario.verification === "verified" ? "verified" : "conditional"} />}
      </SectionHeader>
      {scenario.allocation.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">{scenario.explanation}</p>
      ) : (
        <div role="group" aria-labelledby="allocation-heading" tabIndex={0} className="overflow-x-auto border-t focus-visible:-outline-offset-2">
          <table className="w-full min-w-[680px] text-table">
            <thead className="bg-hover/60"><tr>
              <th scope="col" className={cn(th, "ps-4 sm:ps-5")}>Produkt</th><th scope="col" className={th}>Dodavatel</th><th scope="col" className={`${th} text-right`}>Nakoupit</th><th scope="col" className={`${th} text-right`}>Přebytek</th><th scope="col" className={`${th} pe-4 text-right sm:pe-5`}>Celkem</th>
            </tr></thead>
            <tbody className="divide-y">
              {scenario.allocation.map((a) => {
                const line = lines.get(a.requestLineId);
                return (
                  <tr key={a.requestLineId} className="row hover:bg-hover/50">
                    <td className={cn(td, "ps-4 sm:ps-5")}>{line?.description}</td>
                    <td className={td}><span className="flex items-center gap-2"><span aria-hidden className="size-2 shrink-0 rounded-[3px]" style={{ background: colour.get(a.supplierId) }} />{supplierName.get(a.supplierId)}</span></td>
                    <td className={`${td} num text-right`}>{formatDecimal(a.quantity)} {line?.unit}</td>
                    <td className={`${td} num text-right text-muted-foreground`}>{a.surplus === "0" ? "—" : `${formatDecimal(a.surplus)} ${line?.unit}`}</td>
                    <td className={`${td} num pe-4 text-right sm:pe-5`}>{money(a.total, cur)}</td>
                  </tr>
                );
              })}
            </tbody>
            {scenario.totals && (
              <tfoot className="border-t bg-hover/40 text-muted-foreground">
                {(["goods", "delivery", "fees"] as const).map((k) => <tr key={k}><td colSpan={4} className="px-3 pt-2 pb-0.5 text-right">{{ goods: "Zboží", delivery: "Doprava", fees: "Poplatky" }[k]}</td><td className="num px-3 pt-2 pb-0.5 pe-4 text-right sm:pe-5">{money(scenario.totals![k], cur)}</td></tr>)}
                <tr className="text-foreground"><td colSpan={4} className="px-3 py-2.5 text-right font-semibold">Celkem</td><td className="num px-3 py-2.5 pe-4 text-right font-semibold sm:pe-5">{money(scenario.totals.total, cur)}</td></tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {scenario.conditions.length > 0 && (
        <ul className="space-y-1 border-t bg-warning-subtle/50 px-5 py-2.5 text-xs">{scenario.conditions.map((c, i) => <li key={i} className="flex gap-1.5"><CircleDashed className="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />Podmínka: {c.message}</li>)}</ul>
      )}
    </section>
  );
}

function Savings({ result }: { result: ComparisonResult }) {
  const cur = result.currency;
  return (
    <section aria-labelledby="savings-heading" className="card overflow-hidden">
      <SectionHeader id="savings-heading" title="Úspora proti srovnávacím základům" meta="Podmíněná úspora závisí na údajích, které v nabídkách chybí, a není zaručená." />
      <ul className="divide-y border-t">
        {result.savings.map((s) => (
          <li key={`${s.baseline}-${s.scenarioId}`} className="grid gap-1.5 px-5 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="min-w-0">
              <p className="text-sm font-medium">{s.label}</p>
              <p className="text-xs text-muted-foreground">{s.available ? [...s.notes].join(" ") : s.reason}</p>
            </div>
            {s.available && s.absolute !== null ? (
              <div className="md:text-right">
                <p className="num text-sm"><span className={cn("font-semibold", !s.conditional && "text-success")}>{money(s.absolute, cur)}</span>{s.percent !== null && ` (${formatDecimal(s.percent, 2)} %)`}</p>
                <p className="num text-xs text-muted-foreground">{money(s.baselineTotal, cur)} → {money(s.scenarioTotal, cur)}</p>
                <BasisTag basis={s.conditional ? "conditional" : "verified"}>{s.conditional ? "podmíněně" : "ověřeno"}</BasisTag>
              </div>
            ) : <BasisTag basis="missing">nelze spočítat</BasisTag>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Matrix + evidence inspector (Graphite concept: keyboard first) ─────────────────────── */

const WIDE = "(min-width: 1280px)";
function subscribeWide(notify: () => void) {
  const q = matchMedia(WIDE);
  q.addEventListener("change", notify);
  return () => q.removeEventListener("change", notify);
}

type Pick = { lineId: string; optionKey: string | null };

function Matrix({ detail, basis }: { detail: ComparisonDetail; basis: string }) {
  const { result } = detail.comparison;
  const cur = result.currency;
  const [productFilter, setProductFilter] = useState("");
  const visibleLines = result.lines.filter((line) => line.description.toLocaleLowerCase("cs").includes(productFilter.trim().toLocaleLowerCase("cs")));
  const columns = result.suppliers.map((s) => ({ offerId: s.offerId, name: s.supplierName, filename: s.filename }));
  const [active, setActive] = useState(0);
  const [pick, setPick] = useState<Pick | null>(null);
  const wide = useSyncExternalStore(subscribeWide, () => matchMedia(WIDE).matches, () => true);
  const grid = useRef<HTMLDivElement>(null);
  const row = Math.min(active, Math.max(0, visibleLines.length - 1));

  const openFor = (line: LineResult, optionKey: string | null = null) => {
    const lowest = line.lowest.state === "none" ? null : line.lowest.optionKeys[0];
    setPick({ lineId: line.requestLineId, optionKey: optionKey ?? lowest ?? line.options[0]?.key ?? null });
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("input, button, a, summary")) return;
    const key = event.key.toLowerCase();
    if (key === "j" || key === "arrowdown" || key === "k" || key === "arrowup") {
      event.preventDefault();
      const next = Math.max(0, Math.min(visibleLines.length - 1, row + (key === "j" || key === "arrowdown" ? 1 : -1)));
      setActive(next);
      if (pick && visibleLines[next]) openFor(visibleLines[next]);
      grid.current?.querySelector<HTMLElement>(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (key === "enter" && visibleLines[row]) {
      event.preventDefault();
      openFor(visibleLines[row]);
    } else if (key === "escape" && pick) {
      event.preventDefault();
      setPick(null);
    }
  }

  const pickedLine = pick ? result.lines.find((l) => l.requestLineId === pick.lineId) ?? null : null;
  const inspector = pickedLine && <Inspector line={pickedLine} optionKey={pick!.optionKey} detail={detail} onPick={(optionKey) => setPick({ lineId: pickedLine.requestLineId, optionKey })} onClose={() => setPick(null)} />;

  return (
    <section aria-labelledby="matrix-heading" className={cn("grid items-start gap-4", pick && wide && "xl:grid-cols-[minmax(0,1fr)_380px]")}>
      <div className="card min-w-0 overflow-hidden">
        <SectionHeader id="matrix-heading" title="Produkty × dodavatelé" meta={`${cur} ${basis}, za požadované množství`}>
          <label className="control-field flex h-9 w-full items-center gap-2 rounded-lg border border-border-strong bg-panel px-2.5 focus-within:border-primary sm:w-64">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input type="search" aria-label="Filtrovat produkty porovnání" placeholder="Hledat produkt…" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" value={productFilter} onChange={(event) => { setProductFilter(event.target.value); setActive(0); }} />
          </label>
          <span role="status" className="tabular shrink-0 text-table text-muted-foreground">{visibleLines.length} z {result.lines.length}</span>
        </SectionHeader>
        <p className="flex items-center gap-1.5 px-5 pb-2.5 text-xs text-muted-foreground max-md:hidden"><Keyboard className="size-3.5" aria-hidden="true" /><kbd className="font-sans">J</kbd>/<kbd className="font-sans">K</kbd> mezi řádky · <kbd className="font-sans">Enter</kbd> zdroje výpočtu · <kbd className="font-sans">Esc</kbd> zavřít</p>
        <div ref={grid} role="group" aria-label="Ceny produktů u dodavatelů" aria-describedby="matrix-heading" tabIndex={0} onKeyDown={onKeyDown}
          className="overflow-x-auto border-t outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <table className="w-full text-table" style={{ minWidth: 240 + columns.length * 190 }}>
            <thead><tr>
              <th scope="col" className={cn(th, "sticky left-0 z-10 bg-hover ps-4 sm:ps-5")}>Produkt</th>
              {columns.map((c) => <th key={c.offerId} scope="col" className={cn(th, "bg-hover")}><span className="block font-semibold text-foreground">{c.name}</span><span className="block max-w-44 truncate text-xs font-normal" title={c.filename}>{c.filename}</span></th>)}
            </tr></thead>
            <tbody className="divide-y">
              {!visibleLines.length && <tr><td className="p-5 text-sm text-muted-foreground" colSpan={columns.length + 1}>Hledaný produkt v porovnání není.</td></tr>}
              {visibleLines.map((line, index) => {
                const lowest = line.lowest.state === "none" ? [] : line.lowest.optionKeys;
                const current = index === row;
                const open = pick?.lineId === line.requestLineId;
                return (
                  <tr key={line.requestLineId} data-row={index} data-active={current || undefined} onClick={() => setActive(index)}
                    className={cn("group/row", open ? "bg-selected" : current ? "bg-hover/60" : "hover:bg-hover/40")}>
                    <th scope="row" className={cn("sticky left-0 z-[1] px-3 py-2.5 ps-4 text-left align-top font-normal sm:ps-5", open ? "bg-selected" : current ? "bg-[color-mix(in_oklab,var(--hover)_60%,var(--panel))]" : "bg-panel")}>
                      {current && <span aria-hidden className="absolute inset-y-1.5 start-0 w-[3px] rounded-e-full bg-primary" />}
                      <span className="block font-medium wrap-anywhere">{line.description}</span>
                      <span className="num text-xs text-muted-foreground">{formatDecimal(line.quantity)} {line.unit}</span>
                      {line.lowest.state === "none" && <span className="block text-xs text-warning">{line.lowest.reason}</span>}
                    </th>
                    {columns.map((c) => <MatrixCell key={c.offerId} line={line} options={line.options.filter((o) => o.offerId === c.offerId)} excluded={line.excluded.filter((e) => e.offerId === c.offerId)} lowest={lowest} conditional={line.lowest.state === "conditional"} cur={cur} onInspect={(key) => { setActive(index); openFor(line, key); }} />)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {wide ? inspector : (
        <BottomSheet open={!!pickedLine} onOpenChange={(open) => !open && setPick(null)} label="Zdroje výpočtu">{inspector}</BottomSheet>
      )}
      <span className="sr-only" aria-live="polite">{pickedLine ? `Zdroje: ${pickedLine.description}` : ""}</span>
    </section>
  );
}

function MatrixCell({ line, options, excluded, lowest, conditional, cur, onInspect }: { line: LineResult; options: LineOption[]; excluded: LineResult["excluded"]; lowest: string[]; conditional: boolean; cur: string; onInspect: (optionKey: string) => void }) {
  if (!options.length && !excluded.length) return <td className={`${td} text-muted-foreground`}>bez nabídky</td>;
  return (
    <td className={`${td} max-w-60`}>
      {options.map((o) => {
        const best = lowest.includes(o.key);
        return (
          <div key={o.key} className={cn(best && "-m-1.5 rounded-lg p-1.5", best && (conditional ? "bg-warning-subtle" : "bg-success-subtle"))}>
            <span className="num block font-semibold">{amount(o.total, cur)}</span>
            <span className="num block text-xs text-muted-foreground">{o.unitPrice.state === "known" ? `${formatDecimal(o.unitPrice.value, 2)} ${cur}/${line.unit}` : "jedn. cena neznámá"}{o.surplus !== "0" && ` · přebytek ${formatDecimal(o.surplus)} ${line.unit}`}</span>
            {best && <span className={cn("mt-0.5 flex items-center gap-1 text-xs font-medium", conditional ? "text-warning" : "text-success")}>{conditional ? <CircleDashed className="size-3" aria-hidden="true" /> : <CircleCheck className="size-3" aria-hidden="true" />}{conditional ? "Nejnižší (podmíněně)" : "Nejnižší ověřená"}</span>}
            {o.missing.filter((m) => m.impact !== "info").map((m, i) => <span key={i} className="block text-xs text-warning">{m.message}</span>)}
            <button type="button" onClick={(event) => { event.stopPropagation(); onInspect(o.key); }} className="mt-1 inline-flex items-center gap-1 rounded text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              Výpočet a zdroje<ArrowRight className="size-3" aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {excluded.map((e) => (
        <div key={e.offerLineId} className="mt-1 text-xs">
          <Status icon={CircleSlash} tone="neutral">Vyloučeno</Status>
          <ul className="mt-0.5 text-muted-foreground">{e.reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul>
        </div>
      ))}
    </td>
  );
}

function provenanceLabel(e: LineOption["evidence"][number]) {
  const p = e.provenance;
  return p.kind === "cell" ? (p.locator ?? p.cellId ?? "buňka dokumentu")
    : p.kind === "review" ? `opraveno: ${p.actor ?? "kontrola"}`
    : p.kind === "offer_terms" ? `podmínky: ${p.note}`
    : p.kind === "commercial_term" ? `obchodní podmínka${p.locator ? ` · ${p.locator}` : ""}`
    : p.kind === "match_decision" ? "párování"
    : "požadavek";
}

function Inspector({ line, optionKey, detail, onPick, onClose }: { line: LineResult; optionKey: string | null; detail: ComparisonDetail; onPick: (key: string) => void; onClose: () => void }) {
  const { result, input } = detail.comparison;
  const cur = result.currency;
  const option = line.options.find((o) => o.key === optionKey) ?? line.options[0] ?? null;
  const offer = option ? input.offers.find((o) => o.id === option.offerId) : null;
  const lowest = line.lowest.state === "none" ? [] : line.lowest.optionKeys;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [line.requestLineId]);
  const basis: MoneyBasis | undefined = !option ? undefined : option.total.state !== "known" ? "missing" : lowest.includes(option.key) ? (line.lowest.state === "conditional" ? "conditional" : "verified") : undefined;
  return (
    <aside aria-labelledby="inspector-title" className="materialize min-w-0 xl:card xl:sticky xl:top-[calc(72px+var(--safe-t))] xl:max-h-[calc(100dvh-88px-var(--safe-t))] xl:overflow-y-auto">
      <div className="flex items-start gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted-foreground">Zdroje výpočtu</p>
          <h4 id="inspector-title" ref={heading} tabIndex={-1} className="mt-0.5 text-[15px] leading-snug font-semibold outline-none wrap-anywhere">{line.description}</h4>
          <p className="num mt-0.5 text-xs text-muted-foreground">Požadováno {formatDecimal(line.quantity)} {line.unit}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Zavřít zdroje" onClick={onClose} className="max-xl:hidden"><X aria-hidden="true" /></Button>
      </div>
      {line.options.length > 1 && (
        <div role="radiogroup" aria-label="Nabídka" className="flex flex-wrap gap-1.5 px-5 pb-3">
          {line.options.map((o) => (
            <button key={o.key} type="button" role="radio" aria-checked={o.key === option?.key} onClick={() => onPick(o.key)}
              className="press h-7 rounded-full px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-foreground aria-checked:text-background aria-[checked=false]:bg-hover">
              {input.offers.find((x) => x.id === o.offerId)?.supplierName ?? o.offerId}
            </button>
          ))}
        </div>
      )}
      {!option ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">Žádná započitatelná nabídka. {line.lowest.state === "none" ? line.lowest.reason : ""}</p>
      ) : (
        <div className="space-y-4 border-t px-5 py-4">
          <div className="flex items-end justify-between gap-3">
            <MoneyFigure value={amount(option.total, cur)} basis={basis} size="lg" />
            <div className="text-right text-xs text-muted-foreground">
              <p className="num">{option.unitPrice.state === "known" ? `${formatDecimal(option.unitPrice.value, 2)} ${cur}/${line.unit}` : "jedn. cena neznámá"}</p>
              <p className="num">nakoupit {formatDecimal(option.quantity)} {line.unit}{option.surplus !== "0" && ` · přebytek ${formatDecimal(option.surplus)}`}</p>
            </div>
          </div>
          {option.total.state !== "known" && option.lowerBound && <p className="flex flex-wrap items-center gap-2 text-sm"><span className="num font-medium">{money(option.lowerBound, cur)}</span><BasisTag basis="lower_bound" /></p>}
          {option.missing.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-warning-subtle px-3 py-2 text-xs">{option.missing.map((m, i) => <li key={i} className="flex gap-1.5"><CircleHelp className="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />{m.message}</li>)}</ul>
          )}
          {(option.implications.length > 0 || option.steps.length > 0) && (
            <div>
              <h5 className="mb-1.5 text-xs font-medium text-muted-foreground">Výpočet</h5>
              <ol className="num space-y-1 border-s ps-3 text-xs">{[...option.implications, ...option.steps].map((s, i) => <li key={i} className="wrap-anywhere">{s}</li>)}</ol>
            </div>
          )}
          <div>
            <h5 className="mb-1.5 text-xs font-medium text-muted-foreground">Zdroje hodnot</h5>
            <ul className="space-y-1.5">
              {option.evidence.map((e, i) => (
                <li key={i} className="rounded-lg bg-hover/60 px-3 py-2 text-xs">
                  <span className="flex flex-wrap justify-between gap-x-2"><span className="font-medium">{e.label}</span><span className="num">{e.value ?? "—"}</span></span>
                  <span className="mt-0.5 block text-muted-foreground wrap-anywhere">{provenanceLabel(e)}</span>
                  {e.provenance.kind === "cell" && e.provenance.text && <span className="mt-1 block border-s-2 border-primary/50 ps-2 text-muted-foreground italic wrap-anywhere">„{e.provenance.text}“</span>}
                </li>
              ))}
            </ul>
          </div>
          {offer && (
            <Button asChild variant="outline" size="sm" className="w-full">
              <Link href={`/documents/${offer.documentId}`}><FileText aria-hidden="true" />Otevřít dokument {offer.filename}</Link>
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}

/* ── Commercial terms ────────────────────────────────────────────────────────────────────── */

const REASON: Record<string, string> = { applied: "Započteno", pending_review: "Čeká na kontrolu", rejected: "Zamítnuto", expired: "Platnost skončila", not_yet_valid: "Dosud neplatí", conflict: "Rozpor", unresolved: "Nevyřešená podmínka", information: "Pro informaci", superseded_by_line: "Použita položka", not_applicable: "Nepoužito" };

function CommercialImpact({ result, input }: { result: ComparisonResult; input: EngineInput }) {
  const cur = result.currency;
  const best = result.suppliers.find((x) => x.rank === 1);
  return (
    <section aria-labelledby="commercial-impact" className="card overflow-hidden text-sm">
      <SectionHeader id="commercial-impact" title="Jak podmínky ovlivnily pořadí" />
      <div className="grid border-t md:grid-cols-2 xl:grid-cols-3">
        {result.suppliers.map((s) => {
          const offer = input.offers.find((o) => o.id === s.offerId)!;
          const explanation = s.rank === 1 ? "Nejnižší celková cena mezi úplnými nabídkami včetně dopravy a poplatků."
            : s.rank && best ? `Vyšší celková cena než u dodavatele ${best.supplierName} (${amount(best.total, cur)}).`
            : s.missingLineIds.length ? `Chybějící položky: ${s.missingLineIds.length}. Nabídku nelze porovnat jako úplnou.`
            : `Bez pořadí · ${CATEGORY[s.category].label}`;
          return (
            <div key={s.offerId} className="space-y-2 border-b p-5 wrap-anywhere md:border-e">
              <h4 className="flex flex-wrap items-baseline justify-between gap-x-2 font-semibold">{s.supplierName}<span className="num text-table font-medium">{amount(s.total, cur)}</span></h4>
              <p className="text-muted-foreground text-pretty">{explanation}</p>
              <Link className="inline-flex items-center gap-1 text-table font-medium text-primary hover:underline" href={`/documents/${offer.documentId}#commercial`}><FileText className="size-3.5" aria-hidden="true" />{offer.filename}</Link>
              {offer.conditions?.map((m, i) => <p key={i} className="text-table">{m.message}</p>)}
              {offer.commercialTerms?.facts.map((f, i) => (
                <details key={i} className="rounded-lg text-table open:bg-hover/50">
                  <summary className="cursor-pointer rounded-lg px-2 py-1.5 hover:bg-hover">{REASON[f.reason]} · {TYPE_LABEL[f.type as TermType]} · {f.summary}</summary>
                  <div className="px-2 pb-2">
                    <blockquote className="my-1 border-s-2 border-primary/50 ps-3 text-muted-foreground">{f.excerpt}</blockquote>
                    <Link className="text-primary underline-offset-2 hover:underline" href={`/documents/${f.documentId ?? offer.documentId}#term-${f.termId}`}>Otevřít zdroj {f.locator}</Link>
                  </div>
                </details>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
