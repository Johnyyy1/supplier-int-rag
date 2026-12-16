import type { AnswerTable, Fact, Language } from "../../lib/copilot/types.ts";
import { formatAmount } from "../../lib/copilot/types.ts";
import { compare } from "../pipeline/numbers.ts";
import type { Amount, LineOption, ScenarioResult, SupplierResult } from "../../lib/procurement/terms.ts";
import type { ModelAnswer } from "./verify.ts";
import type { Operation } from "./tools.ts";

/**
 * Predefined presentation of tool results. The model may only ask for one of
 * these by operation id; every cell is formatted here from the tool's data.
 */

const T = {
  cs: { rank: "Pořadí", supplier: "Dodavatel", category: "Kategorie", goods: "Zboží", delivery: "Doprava", fees: "Poplatky", total: "Celkem", coverage: "Pokrytí", line: "Položka", qty: "Množství", unit: "Cena/jedn.", status: "Stav", before: "Dříve", now: "Nyní", delta: "Rozdíl", unknown: "neznámé", excluded: "vyloučeno", eligible: "způsobilá", suppliers: "Srovnání dodavatelů", allocation: "Rozdělení nákupu", offers: "Nabídky k položce", deltaTitle: "Změna oproti dřívějšímu porovnání", lower: "Dolní mez při neznámých nákladech", transient: "Přepočet uloženého porovnání, neuloženo.", conditional: "Podmíněný výsledek: závisí na neznámých údajích.", notComparable: "Porovnání nejsou ve stejné měně nebo základu DPH." },
  en: { rank: "Rank", supplier: "Supplier", category: "Category", goods: "Goods", delivery: "Delivery", fees: "Fees", total: "Total", coverage: "Coverage", line: "Line", qty: "Quantity", unit: "Unit price", status: "Status", before: "Before", now: "Now", delta: "Change", unknown: "unknown", excluded: "excluded", eligible: "eligible", suppliers: "Supplier comparison", allocation: "Purchase allocation", offers: "Offers for line", deltaTitle: "Change since the earlier comparison", lower: "Lower bound with unknown costs", transient: "Recalculation of a stored comparison, not saved.", conditional: "Conditional result: depends on unknown facts.", notComparable: "The comparisons do not share currency and VAT basis." },
};

const CATEGORY = {
  cs: { complete: "úplná", complete_unknown_terms: "úplná, neznámé podmínky", partial: "částečná", below_minimum: "pod minimem", ineligible: "nezpůsobilá" },
  en: { complete: "complete", complete_unknown_terms: "complete, unknown terms", partial: "partial", below_minimum: "below minimum", ineligible: "ineligible" },
};

export interface Ordering { kind: AnswerTable["kind"]; title: string; comparisonId: string; suppliers: { id: string; name: string }[] }

export function buildTables(display: ModelAnswer["display"], ops: Operation[], referenced: Fact[], lang: Language) {
  const t = T[lang];
  const tables: AnswerTable[] = [];
  const orderings: Ordering[] = [];
  const byId = new Map(ops.filter((o) => o.ok).map((o) => [o.operationId, o]));
  const requests = [...display];
  // Weaker models often omit `display`: show the scenario or supplier table their facts came from.
  if (!requests.length) {
    const scenarioFact = referenced.find((f) => f.scope.scenarioId && (f.tool === "calculateScenarios" || f.tool === "getComparisonSummary"));
    const supplierFact = referenced.find((f) => f.tool === "compareSuppliers");
    if (scenarioFact) requests.push({ kind: "allocation", operationId: scenarioFact.operationId, scenarioId: scenarioFact.scope.scenarioId });
    else if (supplierFact) requests.push({ kind: "supplier_comparison", operationId: supplierFact.operationId });
  }
  const seen = new Set<string>();
  for (const d of requests) {
    const key = JSON.stringify(d);
    const op = byId.get(d.operationId);
    if (seen.has(key) || !op) continue;
    seen.add(key);
    const m = op.meta[0];
    if (!m) continue;
    const provenance = { comparisonId: m.comparisonId, asOf: m.asOf, currency: m.currency, basis: m.basis, transient: op.tool === "calculateScenarios" };
    const money = (v: string | null | undefined) => (v == null ? t.unknown : `${formatAmount(v, 2, lang)} ${m.currency}`);
    const amount = (a: Amount) => (a.state === "known" ? money(a.value) : t.unknown);
    const name = (id: string) => m.suppliers.get(id) ?? id.slice(0, 8);
    const lineName = (id: string) => m.lines.get(id)?.description ?? id;

    if (d.kind === "supplier_comparison" && op.tool === "compareSuppliers") {
      // Ranked first, then unranked by their known total (unknown last), then by name: a stable order users can refer to.
      const known = (s: SupplierResult) => (s.total.state === "known" ? s.total.value : s.knownTotal);
      const rows = [...(op.data as SupplierResult[])].sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)
        || Number(a.total.state === "unknown") - Number(b.total.state === "unknown")
        || (known(a) !== null && known(b) !== null ? compare(known(a)!, known(b)!) : 0)
        || a.supplierName.localeCompare(b.supplierName, "cs"));
      tables.push({
        kind: d.kind, title: t.suppliers, provenance, columns: [t.rank, t.supplier, t.category, t.goods, t.delivery, t.fees, t.total, t.coverage],
        rows: rows.map((s) => ({
          cells: [s.rank ? `${s.rank}.` : "—", s.supplierName, CATEGORY[lang][s.category], amount(s.goods), amount(s.delivery), amount(s.orderFee), amount(s.total), `${s.coveredLineIds.length}/${s.coveredLineIds.length + s.missingLineIds.length}`],
          tone: s.category === "ineligible" ? "muted" : s.total.state === "unknown" ? "warning" : undefined,
        })),
        notes: [],
      });
      orderings.push({ kind: d.kind, title: t.suppliers, comparisonId: m.comparisonId, suppliers: rows.map((s) => ({ id: s.supplierId, name: s.supplierName })) });
    } else if (d.kind === "allocation" && (op.tool === "calculateScenarios" || op.tool === "getComparisonSummary")) {
      const scenarios = op.tool === "calculateScenarios" ? (op.data as ScenarioResult[]) : (op.data as { scenarios: ScenarioResult[] }).scenarios;
      const s = scenarios.find((x) => x.id === d.scenarioId) ?? scenarios[0];
      if (!s) continue;
      const suppliers = [...new Set(s.allocation.map((a) => a.supplierId))];
      tables.push({
        kind: d.kind, title: `${t.allocation}: ${s.label}`, provenance, columns: [t.line, t.supplier, t.qty, t.total],
        rows: [
          ...s.allocation.map((a) => ({ cells: [lineName(a.requestLineId), name(a.supplierId), `${formatAmount(a.quantity, null, lang)} ${m.lines.get(a.requestLineId)?.unit ?? ""}`.trim(), money(a.total)] })),
          ...(s.totals ? [
            { cells: [t.delivery, "", "", money(s.totals.delivery)], tone: "muted" as const },
            { cells: [t.fees, "", "", money(s.totals.fees)], tone: "muted" as const },
            { cells: [t.total, "", "", money(s.totals.total)], tone: "total" as const },
          ] : []),
        ],
        notes: [
          ...(provenance.transient ? [t.transient] : []),
          ...(s.verification === "conditional" ? [t.conditional] : []),
          ...(!s.totals && s.optimistic ? [`${t.lower}: ${money(s.optimistic.total)}`] : []),
          ...s.conditions.slice(0, 5).map((c) => c.message),
        ],
      });
      orderings.push({ kind: d.kind, title: `${t.allocation}: ${s.label}`, comparisonId: m.comparisonId, suppliers: suppliers.map((id) => ({ id, name: name(id) })) });
    } else if (d.kind === "line_offers" && op.tool === "getEligibleOffers") {
      const lines = op.data as { requestLineId: string; eligible: LineOption[]; excluded: { supplierId: string; description: string; reasons: { message: string }[] }[] }[];
      const l = lines.find((x) => x.requestLineId === d.requestLineId) ?? lines[0];
      if (!l) continue;
      const eligible = [...l.eligible].sort((a, b) => (a.total.state === "known" && b.total.state === "known" ? compare(a.total.value, b.total.value) : a.total.state === "known" ? -1 : 1));
      tables.push({
        kind: d.kind, title: `${t.offers}: ${lineName(l.requestLineId)}`, provenance, columns: [t.supplier, t.qty, t.unit, t.total, t.status],
        rows: [
          ...eligible.map((o) => ({ cells: [name(o.supplierId), `${formatAmount(o.quantity, null, lang)} ${m.lines.get(l.requestLineId)?.unit ?? ""}`.trim(), o.unitPrice.state === "known" ? `${formatAmount(o.unitPrice.value, null, lang)} ${m.currency}` : t.unknown, amount(o.total), t.eligible], tone: o.total.state === "unknown" ? "warning" as const : undefined })),
          ...l.excluded.map((x) => ({ cells: [name(x.supplierId), "—", "—", "—", `${t.excluded}: ${x.reasons.map((r) => r.message).join(" ")}`], tone: "muted" as const })),
        ],
        notes: [],
      });
      orderings.push({ kind: d.kind, title: `${t.offers}: ${lineName(l.requestLineId)}`, comparisonId: m.comparisonId, suppliers: eligible.map((o) => ({ id: o.supplierId, name: name(o.supplierId) })) });
    } else if (d.kind === "snapshot_delta" && op.tool === "compareSnapshots") {
      const delta = op.data as { comparable: boolean; scenarios: { label: string; before: string | null; now: string | null; delta: string | null }[]; lines: { description: string; before: string | null; now: string | null; delta: string | null }[] };
      const signed = (v: string | null) => (v === null ? t.unknown : `${v.startsWith("-") ? "" : "+"}${money(v)}`);
      tables.push({
        kind: d.kind, title: t.deltaTitle, provenance: { ...provenance, transient: true }, columns: [t.line, t.before, t.now, t.delta],
        rows: [...delta.scenarios, ...delta.lines].map((r) => ({ cells: ["label" in r ? r.label : r.description, money(r.before), money(r.now), signed(r.delta)] })),
        notes: delta.comparable ? [] : [t.notComparable],
      });
    }
  }
  return { tables, orderings };
}
