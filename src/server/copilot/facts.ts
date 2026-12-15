import type { Fact, FactKind, Language } from "../../lib/copilot/types.ts";
import { formatAmount } from "../../lib/copilot/types.ts";
import type { Amount, ComparisonResult, LineOption, ScenarioResult, SupplierResult } from "../../lib/procurement/terms.ts";

/**
 * Turns deterministic tool results into a ledger of typed facts. The model sees
 * `{id, label, display}` and refers to a fact by id; the server renders the
 * value from here. Only values a deterministic tool returned become facts.
 */

/** What a fact needs from the stored comparison behind a tool result. */
export interface ComparisonMeta {
  comparisonId: string;
  requestId: string;
  projectId: string;
  asOf: string;
  createdAt: string;
  currency: string;
  basis: "net" | "gross";
  suppliers: Map<string, string>;
  lines: Map<string, { description: string; unit: string }>;
}

export const metaFromResult = (comparisonId: string, row: { requestId: string; createdAt: Date | string; result: ComparisonResult; input: { asOf: string; request: { projectId: string } } }): ComparisonMeta => ({
  comparisonId,
  requestId: row.requestId,
  projectId: row.input.request.projectId,
  asOf: row.input.asOf,
  createdAt: new Date(row.createdAt).toISOString(),
  currency: row.result.currency,
  basis: row.result.priceBasis,
  suppliers: new Map(row.result.suppliers.map((s) => [s.supplierId, s.supplierName])),
  lines: new Map(row.result.lines.map((l) => [l.requestLineId, { description: l.description, unit: l.unit }])),
});

type Draft = Omit<Fact, "id" | "display" | "tool" | "operationId">;

export class FactLedger {
  readonly facts = new Map<string, Fact>();
  private language: Language;
  constructor(language: Language) {
    this.language = language;
  }

  add(tool: string, operationId: string, drafts: Draft[], cap = 80) {
    const added: Fact[] = [];
    for (const draft of drafts.slice(0, cap)) {
      const id = `F${this.facts.size + 1}`;
      const fact: Fact = { ...draft, id, tool, operationId, display: display(draft, this.language) };
      this.facts.set(id, fact);
      added.push(fact);
    }
    return { added, truncated: drafts.length > cap };
  }
}

function display(f: Draft, language: Language) {
  if (f.kind === "money") return `${formatAmount(f.value, 2, language)} ${f.currency ?? ""}`.trim();
  if (f.kind === "unit_price") return `${formatAmount(f.value, null, language)} ${f.currency ?? ""}${f.unit ? `/${f.unit}` : ""}`.trim();
  if (f.kind === "quantity") return `${formatAmount(f.value, null, language)} ${f.unit ?? ""}`.trim();
  return formatAmount(f.value, null, language);
}

const DECIMAL = /^-?\d+(\.\d+)?$/;
const money = (label: string, value: string | null | undefined, m: ComparisonMeta, authority: Fact["authority"], scope: Fact["scope"]): Draft[] =>
  value != null && DECIMAL.test(value) ? [{ kind: "money", label, value, currency: m.currency, basis: m.basis, authority, scope: { comparisonId: m.comparisonId, ...scope } }] : [];
const known = (a: Amount | undefined) => (a?.state === "known" ? a.value : null);
const supplier = (m: ComparisonMeta, id: string) => m.suppliers.get(id) ?? id.slice(0, 8);
const line = (m: ComparisonMeta, id: string) => m.lines.get(id)?.description ?? id;

const L = {
  cs: { total: "celkem", goods: "zboží", delivery: "doprava", fees: "poplatky", lower: "dolní mez (neznámé náklady = 0)", known: "známá část", partial: (n: number, of: number) => `celkem jen za nabízené položky (${n} z ${of}), nejde o celý nákup`, lowest: "nejnižší ověřený součet řádku", unit: "cena za jednotku", qty: "nakupované množství", base: "dříve", now: "nyní", delta: "rozdíl", missing: "počet chybějících údajů", rank: "pořadí" },
  en: { total: "total", goods: "goods", delivery: "delivery", fees: "fees", lower: "lower bound (unknown costs = 0)", known: "known part", partial: (n: number, of: number) => `total for the offered lines only (${n} of ${of}), not the whole purchase`, lowest: "lowest verified line total", unit: "unit price", qty: "purchase quantity", base: "before", now: "now", delta: "difference", missing: "missing facts", rank: "rank" },
};

export function scenarioFacts(scenarios: ScenarioResult[], m: ComparisonMeta, authority: Fact["authority"], lang: Language): Draft[] {
  const t = L[lang];
  return scenarios.flatMap((s) => [
    ...money(`${s.label}: ${t.total}`, s.totals?.total, m, authority, { scenarioId: s.id }),
    ...money(`${s.label}: ${t.goods}`, s.totals?.goods, m, authority, { scenarioId: s.id }),
    ...money(`${s.label}: ${t.delivery}`, s.totals?.delivery, m, authority, { scenarioId: s.id }),
    ...money(`${s.label}: ${t.fees}`, s.totals?.fees, m, authority, { scenarioId: s.id }),
    ...(s.totals ? [] : money(`${s.label}: ${t.lower}`, s.optimistic?.total, m, authority, { scenarioId: s.id })),
    ...s.allocation.flatMap((a): Draft[] => [
      ...money(`${s.label}: ${line(m, a.requestLineId)} – ${supplier(m, a.supplierId)}`, a.total, m, authority, { scenarioId: s.id, requestLineId: a.requestLineId, supplierId: a.supplierId }),
      { kind: "quantity", label: `${s.label}: ${line(m, a.requestLineId)} – ${t.qty}`, value: a.quantity, unit: m.lines.get(a.requestLineId)?.unit, authority, scope: { comparisonId: m.comparisonId, scenarioId: s.id, requestLineId: a.requestLineId, supplierId: a.supplierId } },
    ]),
  ]);
}

export function supplierFacts(suppliers: SupplierResult[], m: ComparisonMeta, lang: Language): Draft[] {
  const t = L[lang];
  return suppliers.flatMap((s) => {
    const scope = { supplierId: s.supplierId };
    const total = known(s.total);
    // A partial offer's total must not read like the price of the whole purchase.
    const lines = s.coveredLineIds.length + s.missingLineIds.length;
    const label = s.missingLineIds.length ? t.partial(s.coveredLineIds.length, lines) : t.total;
    return [
      ...money(`${s.supplierName}: ${label}`, total, m, "authoritative", scope),
      ...(total ? [] : money(`${s.supplierName}: ${t.known}`, s.knownTotal, m, "authoritative", scope)),
      ...money(`${s.supplierName}: ${t.goods}`, known(s.goods), m, "authoritative", scope),
      ...money(`${s.supplierName}: ${t.delivery}`, known(s.delivery), m, "authoritative", scope),
      ...money(`${s.supplierName}: ${t.fees}`, known(s.orderFee), m, "authoritative", scope),
    ];
  });
}

export function lineFacts(lines: { requestLineId: string; lowest?: { state: string; total?: string }; eligible: LineOption[] }[], m: ComparisonMeta, lang: Language): Draft[] {
  const t = L[lang];
  return lines.flatMap((l) => [
    ...(l.lowest && l.lowest.state !== "none" ? money(`${line(m, l.requestLineId)}: ${t.lowest}`, l.lowest.total, m, "authoritative", { requestLineId: l.requestLineId }) : []),
    ...l.eligible.flatMap((o): Draft[] => {
      const scope = { requestLineId: l.requestLineId, supplierId: o.supplierId, offerLineId: o.offerLineId };
      const name = `${line(m, l.requestLineId)} – ${supplier(m, o.supplierId)}`;
      return [
        ...money(`${name}: ${t.total}`, known(o.total), m, "authoritative", scope),
        ...(known(o.unitPrice) ? [{ kind: "unit_price" as FactKind, label: `${name}: ${t.unit}`, value: known(o.unitPrice)!, currency: m.currency, unit: m.lines.get(l.requestLineId)?.unit, basis: m.basis, authority: "authoritative" as const, scope: { comparisonId: m.comparisonId, ...scope } }] : []),
        { kind: "quantity", label: `${name}: ${t.qty}`, value: o.quantity, unit: m.lines.get(l.requestLineId)?.unit, authority: "authoritative", scope: { comparisonId: m.comparisonId, ...scope } },
      ];
    }),
  ]);
}

export interface SnapshotDelta {
  comparable: boolean;
  currency: string;
  scenarios: { scenarioId: string; label: string; before: string | null; now: string | null; delta: string | null }[];
  lines: { productId: string; description: string; before: string | null; now: string | null; delta: string | null }[];
}

export function deltaFacts(d: SnapshotDelta, base: ComparisonMeta, current: ComparisonMeta, lang: Language): Draft[] {
  if (!d.comparable) return [];
  const t = L[lang];
  const scope = { baseComparisonId: base.comparisonId };
  return [
    ...d.scenarios.flatMap((s) => [
      ...money(`${s.label}: ${t.base}`, s.before, base, "authoritative", { scenarioId: s.scenarioId }),
      ...money(`${s.label}: ${t.now}`, s.now, current, "authoritative", { scenarioId: s.scenarioId }),
      ...money(`${s.label}: ${t.delta}`, s.delta, current, "derived", { scenarioId: s.scenarioId, ...scope }),
    ]),
    ...d.lines.flatMap((l) => [
      ...money(`${l.description}: ${t.base}`, l.before, base, "authoritative", {}),
      ...money(`${l.description}: ${t.now}`, l.now, current, "authoritative", {}),
      ...money(`${l.description}: ${t.delta}`, l.delta, current, "derived", scope),
    ]),
  ];
}

export const countFact = (label: string, value: number, comparisonId?: string): Draft => ({ kind: "count", label, value: String(value), authority: "authoritative", scope: comparisonId ? { comparisonId } : {} });
export const missingLabel = (lang: Language) => L[lang].missing;
