import type { Fact, FactKind, FinancialSemantics, Language, ValueKind } from "../../lib/copilot/types.ts";
import { formatAmount } from "../../lib/copilot/types.ts";
import type { Amount, ComparisonResult, LineOption, Missing, Saving, ScenarioResult, SupplierResult } from "../../lib/procurement/terms.ts";

/**
 * Turns deterministic tool results into a ledger of typed facts. The model sees
 * `{id, label, value, kind, …}` and refers to a fact by id; the server renders
 * the value from here. Only values a deterministic tool returned become facts,
 * and every money fact carries what it represents (FinancialSemantics), so a
 * correctly calculated value cannot silently answer a different question.
 */

/** What a fact needs from the stored comparison behind a tool result. */
export interface ComparisonMeta {
  comparisonId: string;
  requestId: string;
  requestVersion: number;
  projectId: string;
  asOf: string;
  createdAt: string;
  /** Is this the newest stored comparison of its request (when the tool ran)? */
  latest: boolean;
  currency: string;
  basis: "net" | "gross";
  suppliers: Map<string, string>;
  lines: Map<string, { description: string; unit: string; quantity: string; productId: string }>;
}

export const metaFromResult = (comparisonId: string, row: { requestId: string; createdAt: Date | string; result: ComparisonResult; input: { asOf: string; request: { projectId: string; version: number; lines: { id: string; quantity: string; productId: string }[] } } }, latest: boolean): ComparisonMeta => {
  const requested = new Map(row.input.request.lines.map((l) => [l.id, l]));
  return {
    comparisonId,
    requestId: row.requestId,
    requestVersion: row.input.request.version,
    projectId: row.input.request.projectId,
    asOf: row.input.asOf,
    createdAt: new Date(row.createdAt).toISOString(),
    latest,
    currency: row.result.currency,
    basis: row.result.priceBasis,
    suppliers: new Map(row.result.suppliers.map((s) => [s.supplierId, s.supplierName])),
    lines: new Map(row.result.lines.map((l) => [l.requestLineId, { description: l.description, unit: l.unit, quantity: requested.get(l.requestLineId)?.quantity ?? l.quantity, productId: l.productId }])),
  };
};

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

const QUALIFIER = {
  cs: { partial: (n: number, of: number) => `jen ${n} z ${of} položek`, lower: "dolní mez, nejde o dosažitelnou cenu", conditional: "podmíněně", historical: (d: string) => `dřívější porovnání k ${d}` },
  en: { partial: (n: number, of: number) => `${n} of ${of} lines only`, lower: "lower bound, not an achievable price", conditional: "conditional", historical: (d: string) => `earlier comparison as of ${d}` },
};

/** The visible text of a value: the amount plus, where it is not a complete verified total, what it is. */
function display(f: Draft, language: Language) {
  const q = QUALIFIER[language];
  const s = f.semantics;
  const notes = !s ? [] : [
    ...(s.valueKind === "partial_supplier_subtotal" ? [q.partial(s.coverage.lines, s.coverage.of)] : []),
    ...(s.valueKind === "lower_bound" || s.calculation === "lower_bound" ? [q.lower] : []),
    ...(s.calculation === "conditional" ? [q.conditional] : []),
    ...(s.snapshot === "historical" ? [q.historical(s.comparisonAsOf)] : []),
  ];
  const suffix = notes.length ? ` (${[...new Set(notes)].join("; ")})` : "";
  if (f.kind === "money") return `${formatAmount(f.value, 2, language)} ${f.currency ?? ""}`.trim() + suffix;
  if (f.kind === "unit_price") return `${formatAmount(f.value, null, language)} ${f.currency ?? ""}${f.unit ? `/${f.unit}` : ""}`.trim() + suffix;
  if (f.kind === "quantity") return `${formatAmount(f.value, null, language)} ${f.unit ?? ""}`.trim();
  if (f.kind === "percent") return `${formatAmount(f.value, null, language)} %${suffix}`;
  return formatAmount(f.value, null, language);
}

type SemanticsInput = Pick<FinancialSemantics, "valueKind"> & Partial<Omit<FinancialSemantics, "valueKind">>;

/** Semantics with the comparison's defaults; `extra` states what differs. */
function semantics(m: ComparisonMeta, extra: SemanticsInput, snapshot?: FinancialSemantics["snapshot"]): FinancialSemantics {
  return {
    requestId: m.requestId, requestVersion: m.requestVersion, comparisonId: m.comparisonId, comparisonAsOf: m.asOf,
    snapshot: snapshot ?? (m.latest ? "latest" : "historical"), supplierIds: [], currency: m.currency, vat: m.basis, priceBasis: "purchase",
    coverage: { lines: m.lines.size, of: m.lines.size }, included: ["goods", "delivery", "fees"], excluded: [], missing: [],
    calculation: "verified", optimality: "not_applicable", constraints: null, ...extra,
  };
}

const DECIMAL = /^-?\d+(\.\d+)?$/;
const money = (label: string, value: string | null | undefined, m: ComparisonMeta, authority: Fact["authority"], scope: Fact["scope"], sem: FinancialSemantics): Draft[] =>
  value != null && DECIMAL.test(value) ? [{ kind: "money", label, value, currency: m.currency, basis: m.basis, authority, scope: { comparisonId: m.comparisonId, ...scope }, semantics: sem }] : [];
const known = (a: Amount | undefined) => (a?.state === "known" ? a.value : null);
const supplier = (m: ComparisonMeta, id: string) => m.suppliers.get(id) ?? id.slice(0, 8);
const line = (m: ComparisonMeta, id: string) => m.lines.get(id)?.description ?? id;
const messages = (missing: Missing[]) => [...new Set(missing.map((x) => x.message))].slice(0, 5);

const L = {
  cs: { total: "celkem", goods: "zboží", delivery: "doprava", fees: "poplatky", lower: "dolní mez (neznámé náklady = 0)", known: "známá část (dolní mez)", partial: (n: number, of: number) => `celkem jen za nabízené položky (${n} z ${of}), nejde o celý nákup`, lowest: "nejnižší ověřený součet řádku", unit: "cena za jednotku", qty: "nakupované množství", base: "dříve", now: "nyní", delta: "rozdíl", missing: "počet chybějících údajů", saving: "úspora", savingPercent: "úspora v %" },
  en: { total: "total", goods: "goods", delivery: "delivery", fees: "fees", lower: "lower bound (unknown costs = 0)", known: "known part (lower bound)", partial: (n: number, of: number) => `total for the offered lines only (${n} of ${of}), not the whole purchase`, lowest: "lowest verified line total", unit: "unit price", qty: "purchase quantity", base: "before", now: "now", delta: "difference", missing: "missing facts", saving: "savings", savingPercent: "savings in %" },
};

/** Scenario results; `overrides` are the quantity overrides of a recalculation (none for a stored snapshot). */
export function scenarioFacts(scenarios: ScenarioResult[], m: ComparisonMeta, authority: Fact["authority"], lang: Language, overrides: { requestLineId: string; quantity: string }[] = []): Draft[] {
  const t = L[lang];
  // A recalculation of the newest comparison's input is current data; of an older one, historical.
  const snapshot = !m.latest ? "historical" as const : authority === "derived" ? "recalculated" as const : "latest" as const;
  return scenarios.flatMap((s) => {
    const constraints = { maxSuppliers: s.spec.maxSuppliers, excludeSupplierIds: s.spec.excludeSupplierIds, onlySupplierIds: s.spec.onlySupplierIds, quantityOverrides: overrides };
    const calculation = s.verification === "verified" ? "verified" as const : "conditional" as const;
    const base = { supplierIds: s.supplierIds, constraints, missing: messages(s.conditions), calculation, optimality: s.status === "optimal" ? "optimal" as const : "not_proven_optimal" as const };
    const total = (valueKind: ValueKind, extra: Partial<FinancialSemantics> = {}) => semantics(m, { ...base, valueKind, ...extra }, snapshot);
    const kind: ValueKind = snapshot === "historical" ? "historical_total" : calculation === "verified" ? "optimized_total" : "conditional_total";
    const component = (c: "goods" | "delivery" | "fees") => total("cost_component", { component: c, included: [c], excluded: (["goods", "delivery", "fees"] as const).filter((x) => x !== c) });
    const scope = { scenarioId: s.id };
    return [
      ...money(`${s.label}: ${t.total}`, s.totals?.total, m, authority, scope, total(kind)),
      ...money(`${s.label}: ${t.goods}`, s.totals?.goods, m, authority, scope, component("goods")),
      ...money(`${s.label}: ${t.delivery}`, s.totals?.delivery, m, authority, scope, component("delivery")),
      ...money(`${s.label}: ${t.fees}`, s.totals?.fees, m, authority, scope, component("fees")),
      ...(s.totals ? [] : money(`${s.label}: ${t.lower}`, s.optimistic?.total, m, authority, scope, total("lower_bound", { calculation: "lower_bound", optimality: "not_applicable" }))),
      ...s.allocation.flatMap((a): Draft[] => {
        const l = m.lines.get(a.requestLineId);
        const lineScope = { scenarioId: s.id, requestLineId: a.requestLineId, supplierId: a.supplierId };
        return [
          ...money(`${s.label}: ${line(m, a.requestLineId)} – ${supplier(m, a.supplierId)}`, a.total, m, authority, lineScope,
            total("line_total", { supplierIds: [a.supplierId], requestLineId: a.requestLineId, productId: l?.productId, quantity: a.quantity, unit: l?.unit, coverage: { lines: 1, of: m.lines.size }, included: ["goods"], excluded: ["delivery", "fees"] })),
          { kind: "quantity", label: `${s.label}: ${line(m, a.requestLineId)} – ${t.qty}`, value: a.quantity, unit: l?.unit, authority, scope: { comparisonId: m.comparisonId, ...lineScope } },
        ];
      }),
    ];
  });
}

export function supplierFacts(suppliers: SupplierResult[], m: ComparisonMeta, lang: Language): Draft[] {
  const t = L[lang];
  return suppliers.flatMap((s) => {
    const scope = { supplierId: s.supplierId };
    const total = known(s.total);
    const lines = s.coveredLineIds.length + s.missingLineIds.length;
    const partial = s.missingLineIds.length > 0;
    const unknownParts = (["goods", "delivery", "fees"] as const).filter((c) => (c === "goods" ? s.goods : c === "delivery" ? s.delivery : s.orderFee).state !== "known");
    const base = semantics(m, {
      valueKind: partial ? "partial_supplier_subtotal" : "supplier_total", supplierIds: [s.supplierId], coverage: { lines: s.coveredLineIds.length, of: lines },
      included: (["goods", "delivery", "fees"] as const).filter((c) => !unknownParts.includes(c)), excluded: unknownParts, missing: messages(s.missing), optimality: "not_optimized",
    });
    const component = (c: "goods" | "delivery" | "fees") => ({ ...base, valueKind: "cost_component" as const, component: c, included: [c], excluded: (["goods", "delivery", "fees"] as const).filter((x) => x !== c) });
    return [
      // A partial offer's sum must not read like the price of the whole purchase.
      ...money(`${s.supplierName}: ${partial ? t.partial(s.coveredLineIds.length, lines) : t.total}`, total, m, "authoritative", scope, base),
      ...(total ? [] : money(`${s.supplierName}: ${t.known}`, s.knownTotal, m, "authoritative", scope, { ...base, valueKind: partial ? "partial_supplier_subtotal" : "lower_bound", calculation: "lower_bound" })),
      ...money(`${s.supplierName}: ${t.goods}`, known(s.goods), m, "authoritative", scope, component("goods")),
      ...money(`${s.supplierName}: ${t.delivery}`, known(s.delivery), m, "authoritative", scope, component("delivery")),
      ...money(`${s.supplierName}: ${t.fees}`, known(s.orderFee), m, "authoritative", scope, component("fees")),
    ];
  });
}

export function lineFacts(lines: { requestLineId: string; lowest?: { state: string; total?: string; optionKeys?: string[] }; eligible: LineOption[] }[], m: ComparisonMeta, lang: Language): Draft[] {
  const t = L[lang];
  return lines.flatMap((l) => {
    const info = m.lines.get(l.requestLineId);
    const lineSem = (extra: Partial<FinancialSemantics>) => semantics(m, { valueKind: "line_total", requestLineId: l.requestLineId, productId: info?.productId, unit: info?.unit, coverage: { lines: 1, of: m.lines.size }, included: ["goods"], excluded: ["delivery", "fees"], ...extra } as SemanticsInput);
    const lowestSuppliers = [...new Set(l.eligible.filter((o) => l.lowest?.optionKeys?.includes(o.key)).map((o) => o.supplierId))];
    return [
      ...(l.lowest && l.lowest.state !== "none" ? money(`${line(m, l.requestLineId)}: ${t.lowest}`, l.lowest.total, m, "authoritative", { requestLineId: l.requestLineId },
        lineSem({ supplierIds: lowestSuppliers, optimality: "optimal", calculation: l.lowest.state === "verified" ? "verified" : "conditional" })) : []),
      ...l.eligible.flatMap((o): Draft[] => {
        const scope = { requestLineId: l.requestLineId, supplierId: o.supplierId, offerLineId: o.offerLineId };
        const name = `${line(m, l.requestLineId)} – ${supplier(m, o.supplierId)}`;
        const sem = lineSem({ supplierIds: [o.supplierId], quantity: o.quantity, missing: messages(o.missing), optimality: "not_optimized" });
        return [
          ...money(`${name}: ${t.total}`, known(o.total), m, "authoritative", scope, sem),
          ...(known(o.unitPrice) ? [{ kind: "unit_price" as FactKind, label: `${name}: ${t.unit}`, value: known(o.unitPrice)!, currency: m.currency, unit: info?.unit, basis: m.basis, authority: "authoritative" as const, scope: { comparisonId: m.comparisonId, ...scope }, semantics: { ...sem, valueKind: "unit_price" as const, priceBasis: "per_unit" as const } }] : []),
          { kind: "quantity", label: `${name}: ${t.qty}`, value: o.quantity, unit: info?.unit, authority: "authoritative", scope: { comparisonId: m.comparisonId, ...scope } },
        ];
      }),
    ];
  });
}

/** Savings the stored comparison computed (absolute and percentage), for the baselines that have one. */
export function savingFacts(savings: Saving[], scenarios: ScenarioResult[], m: ComparisonMeta, lang: Language): Draft[] {
  const t = L[lang];
  return savings.filter((s) => s.available).flatMap((s) => {
    const main = scenarios.find((x) => x.id === s.scenarioId);
    const sem = semantics(m, {
      valueKind: "absolute_savings", supplierIds: main?.supplierIds ?? [], calculation: s.conditional ? "conditional" : "verified", optimality: "not_applicable",
      constraints: main ? { maxSuppliers: main.spec.maxSuppliers, excludeSupplierIds: main.spec.excludeSupplierIds, onlySupplierIds: main.spec.onlySupplierIds, quantityOverrides: [] } : null,
    });
    const scope = { scenarioId: s.scenarioId };
    return [
      ...money(`${s.label}: ${t.saving}`, s.absolute, m, "authoritative", scope, sem),
      ...(s.percent && DECIMAL.test(s.percent) ? [{ kind: "percent" as const, label: `${s.label}: ${t.savingPercent}`, value: s.percent, authority: "authoritative" as const, scope: { comparisonId: m.comparisonId, ...scope }, semantics: { ...sem, valueKind: "percentage_savings" as const } }] : []),
    ];
  });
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
  // Values of the earlier snapshot are historical whatever its position; the later one keeps its own.
  const older = { ...base, latest: false };
  const lineOf = (m: ComparisonMeta, productId: string) => [...m.lines].find(([, l]) => l.productId === productId)?.[0];
  const sem = (m: ComparisonMeta, valueKind: ValueKind, extra: Partial<FinancialSemantics> = {}) => semantics(m, { valueKind, ...extra } as SemanticsInput);
  return [
    ...d.scenarios.flatMap((s) => [
      ...money(`${s.label}: ${t.base}`, s.before, older, "authoritative", { scenarioId: s.scenarioId }, sem(older, "historical_total", { optimality: "optimal" })),
      ...money(`${s.label}: ${t.now}`, s.now, current, "authoritative", { scenarioId: s.scenarioId }, sem(current, current.latest ? "optimized_total" : "historical_total", { optimality: "optimal" })),
      ...money(`${s.label}: ${t.delta}`, s.delta, current, "derived", { scenarioId: s.scenarioId, ...scope }, sem(current, "difference", { snapshot: "recalculated" })),
    ]),
    ...d.lines.flatMap((l) => {
      const lineSem = (m: ComparisonMeta, valueKind: ValueKind, extra: Partial<FinancialSemantics> = {}) =>
        sem(m, valueKind, { requestLineId: lineOf(m, l.productId), productId: l.productId, coverage: { lines: 1, of: m.lines.size }, included: ["goods"], excluded: ["delivery", "fees"], optimality: "optimal", ...extra });
      return [
        ...money(`${l.description}: ${t.base}`, l.before, older, "authoritative", {}, lineSem(older, "line_total")),
        ...money(`${l.description}: ${t.now}`, l.now, current, "authoritative", {}, lineSem(current, "line_total")),
        ...money(`${l.description}: ${t.delta}`, l.delta, current, "derived", scope, lineSem(current, "difference", { snapshot: "recalculated" })),
      ];
    }),
  ];
}

export const countFact = (label: string, value: number, comparisonId?: string): Draft => ({ kind: "count", label, value: String(value), authority: "authoritative", scope: comparisonId ? { comparisonId } : {} });
export const missingLabel = (lang: Language) => L[lang].missing;
