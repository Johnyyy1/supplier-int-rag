// Compact notation for synthetic procurement cases (eval/procurement/scenarios.json)
// and its conversion to EngineInput. Used by the correctness tests and the
// evaluation runner. Defaults are deliberate and documented in the dataset header.
import type { BaseUnit } from "../../server/pipeline/units.ts";
import { CALCULATION_POLICY, standardScenarios } from "./engine.ts";
import { SOLVER_VERSION } from "./solver.ts";
import type { Charge, ComparisonResult, Currency, EngineInput, MatchState, OfferLine, Provenance, SupplierOffer, Term } from "./terms.ts";

type ChargeSpec = string | { amount: string; vat: "excl" | "incl"; vatRate?: string } | null | "?";
export interface CaseLine {
  id: string; product: string; price?: string | null; basis?: string; vat?: "excl" | "incl" | "?"; vatRate?: string; currency?: Currency;
  packaging?: string; moq?: string; unit?: BaseUnit; match?: MatchState; approved?: boolean; days?: number; available?: string;
  discounts?: [string, string][]; attributes?: Record<string, [string, boolean]>;
}
export interface CaseOffer {
  id: string; supplier?: string; currency?: Currency | "?"; validUntil?: string | "?"; approved?: boolean;
  delivery?: ChargeSpec; freeFrom?: ChargeSpec; orderFee?: ChargeSpec; mov?: ChargeSpec; lines: CaseLine[];
}
export interface Case {
  id: string;
  title: string;
  covers: string[];
  request: {
    currency?: Currency; priceBasis?: "net" | "gross"; maxSuppliers?: number | null; preferred?: string[]; excluded?: string[];
    rates?: { from: Currency; to: Currency; rate: string }[]; baselineSupplier?: string; historical?: { amount: string; currency: Currency; priceBasis: "net" | "gross" };
    lines: { id: string; product: string; quantity: string; unit: BaseUnit; requiredBy?: string; specs?: Record<string, string>; current?: string }[];
  };
  extraExcluded?: string[];
  offers: CaseOffer[];
  why: string;
  expected: Record<string, unknown>;
}

export const AS_OF = "2026-12-13";
const cell = (offerId: string, text: string | null): Provenance => ({ kind: "cell", documentVersionId: offerId, cellId: null, text });
const k = <T,>(value: T, offerId: string, text: string | null = null): Term<T> => ({ state: "known", value, provenance: cell(offerId, text), inferred: false });
const u = <T,>(): Term<T> => ({ state: "unknown", reason: "not_stated" });
const qty = (text: string) => {
  const [amount, unit] = text.split(" ");
  return { amount, unit: unit as BaseUnit };
};
function charge(spec: ChargeSpec | undefined, offerId: string): Term<Charge | null> {
  if (spec === "?") return u();
  if (spec === undefined || spec === null) return { state: "known", value: null, provenance: { kind: "offer_terms", offerTermsId: `terms-${offerId}`, actor: "dataset", note: "none" }, inferred: false };
  const c = typeof spec === "string" ? { amount: spec, vat: "excl" as const, vatRate: null } : { amount: spec.amount, vat: spec.vat, vatRate: spec.vatRate ?? null };
  return { state: "known", value: c, provenance: { kind: "offer_terms", offerTermsId: `terms-${offerId}`, actor: "dataset", note: JSON.stringify(spec) }, inferred: false };
}

export function caseInput(c: Case): EngineInput {
  const offers = c.offers;
  const r = c.request;
  const payload = {
    currency: r.currency ?? "CZK", priceBasis: r.priceBasis ?? "net",
    lines: r.lines.map((l) => ({
      id: l.id, productId: l.product, description: l.product, quantity: l.quantity, unit: l.unit, requiredBy: l.requiredBy ?? null,
      specifications: Object.entries(l.specs ?? {}).map(([attribute, value]) => ({ attribute, value })), currentSupplierId: l.current ?? null,
    })),
    preferredSupplierIds: r.preferred ?? [], excludedSupplierIds: r.excluded ?? [], maxSuppliers: r.maxSuppliers ?? null,
    exchangeRates: (r.rates ?? []).map((x) => ({ ...x, source: "ČNB", asOf: "2026-12-12" })),
    baselineSupplierId: r.baselineSupplier ?? null,
    historicalCost: r.historical ? { ...r.historical, source: "dataset", date: "2026-06-30" } : null,
  } as const;
  const supplierOffers: SupplierOffer[] = offers.map((o) => ({
    id: o.id, documentId: `doc-${o.id}`, runId: `run-${o.id}`, supplierId: o.supplier ?? o.id, supplierName: `Dodavatel ${o.supplier ?? o.id}`, filename: `${o.id}.xlsx`,
    approved: o.approved ?? true,
    currency: o.currency === "?" ? u() : k(o.currency ?? "CZK", o.id),
    validUntil: o.validUntil === "?" ? u() : k(o.validUntil ?? "2027-12-31", o.id),
    deliveryFee: charge(o.delivery, o.id), freeDeliveryFrom: charge(o.freeFrom, o.id), orderFee: charge(o.orderFee, o.id), minimumOrderValue: charge(o.mov, o.id),
    offerTermsId: `terms-${o.id}`, deliveryTermsText: null, paymentTermsText: null,
  }));
  const lines: OfferLine[] = offers.flatMap((o) => o.lines.map((l): OfferLine => {
    const basis = qty(l.basis ?? "1 ks");
    return {
      id: `${o.id}:${l.id}`, offerId: o.id, sourceRowId: l.id, supplierProductId: `sp-${o.id}-${l.id}`, productId: l.product,
      match: { state: l.match ?? "confirmed", provenance: { kind: "match_decision", decisionId: null, status: l.match ?? "confirmed" }, explanation: null },
      approved: l.approved ?? true, description: `${l.product} (${o.id})`,
      attributes: Object.fromEntries(Object.entries(l.attributes ?? {}).map(([key, [value, trusted]]) => [key, { value, trusted }])),
      unit: l.unit ?? basis.unit,
      unitPrice: l.price === null ? u() : k(l.price ?? "0", o.id, l.price ?? null),
      priceBasis: k(basis, o.id, l.basis ?? null),
      currency: l.currency ? k(l.currency, o.id) : o.currency === "?" ? u() : k(o.currency ?? "CZK", o.id),
      vatBasis: l.vat === "?" ? u() : k(l.vat ?? "excl", o.id),
      vatRate: l.vatRate ? k(l.vatRate, o.id) : u(),
      packaging: l.packaging ? k(qty(l.packaging), o.id) : u(),
      minimumOrder: l.moq ? k(l.moq, o.id) : u(),
      deliveryDays: l.days !== undefined ? k(l.days, o.id) : u(),
      availableQuantity: l.available ? k(l.available, o.id) : u(),
      discounts: (l.discounts ?? []).map(([fromQuantity, unitPrice]) => ({ fromQuantity, unitPrice, provenance: cell(o.id, null) })),
    };
  }));
  return {
    policy: CALCULATION_POLICY, asOf: AS_OF,
    request: { id: c.id, versionId: `${c.id}-v1`, version: 1, projectId: "project", name: c.title, ...payload, lines: [...payload.lines], preferredSupplierIds: [...payload.preferredSupplierIds], excludedSupplierIds: [...payload.excludedSupplierIds], exchangeRates: [...payload.exchangeRates] },
    offers: supplierOffers, lines,
    scenarios: standardScenarios(payload, c.extraExcluded ?? []),
    solver: { timeLimitMs: 5000, nodeLimit: 5_000_000, maxAlternatives: 5, version: SOLVER_VERSION },
  };
}

const offerLineOf = (key: string) => key.split("|")[1];

/** Checks only the keys a case states. Returns a list of mismatches (empty = pass). */
export function check(c: Case, result: ComparisonResult): string[] {
  const errors: string[] = [];
  const eq = (path: string, actual: unknown, expected: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push(`${c.id} ${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  };
  const exp = c.expected as Record<string, Record<string, Record<string, unknown> | null>>;
  for (const [lineId, e] of Object.entries(exp.lines ?? {})) {
    const line = result.lines.find((l) => l.requestLineId === lineId)!;
    if (!e) continue;
    if ("lowest" in e) eq(`lines.${lineId}.lowest`, line.lowest.state, e.lowest);
    if ("lowestTotal" in e) eq(`lines.${lineId}.lowestTotal`, "total" in line.lowest ? line.lowest.total : null, e.lowestTotal);
    if ("lowestOffers" in e) eq(`lines.${lineId}.lowestOffers`, "optionKeys" in line.lowest ? line.lowest.optionKeys.map(offerLineOf).sort() : [], e.lowestOffers);
    if ("lowestUnitPrice" in e) eq(`lines.${lineId}.lowestUnitPrice`, line.lowestUnitPrice.map(offerLineOf).sort(), e.lowestUnitPrice);
    for (const [ol, total] of Object.entries((e.options ?? {}) as Record<string, string>)) {
      const o = line.options.find((x) => x.offerLineId === ol);
      eq(`lines.${lineId}.options.${ol}`, o?.total.state === "known" ? o.total.value : o?.total.state ?? "absent", total);
    }
    for (const [ol, q] of Object.entries((e.quantities ?? {}) as Record<string, string>)) eq(`lines.${lineId}.quantities.${ol}`, line.options.find((x) => x.offerLineId === ol)?.quantity, q);
    for (const [ol, codes] of Object.entries((e.excluded ?? {}) as Record<string, string[]>))
      eq(`lines.${lineId}.excluded.${ol}`, [...new Set(line.excluded.find((x) => x.offerLineId === ol)?.reasons.map((r) => r.code) ?? [])], codes);
    if ("unknownTotals" in e) eq(`lines.${lineId}.unknownTotals`, line.options.filter((o) => o.total.state === "unknown").map((o) => o.offerLineId).sort(), e.unknownTotals);
  }
  for (const [id, e] of Object.entries(exp.scenarios ?? {})) {
    const s = result.scenarios.find((x) => x.id === id);
    if (!s) { errors.push(`${c.id} scenario ${id} missing`); continue; }
    if (!e) continue;
    if ("status" in e) eq(`scenarios.${id}.status`, s.status, e.status);
    if ("verification" in e) eq(`scenarios.${id}.verification`, s.verification, e.verification);
    if ("total" in e) eq(`scenarios.${id}.total`, s.totals?.total ?? null, e.total);
    for (const part of ["goods", "delivery", "fees"] as const) if (part in e) eq(`scenarios.${id}.${part}`, s.totals?.[part] ?? null, e[part]);
    if ("allocation" in e) eq(`scenarios.${id}.allocation`, Object.fromEntries(s.allocation.map((a) => [a.requestLineId, offerLineOf(a.optionKey)])), e.allocation);
    if ("alternatives" in e) eq(`scenarios.${id}.alternatives`, s.solver.alternatives.length, e.alternatives);
    if ("optimistic" in e) eq(`scenarios.${id}.optimistic`, s.optimistic?.total ?? null, e.optimistic);
    if ("unboundedOptions" in e) eq(`scenarios.${id}.unboundedOptions`, s.unboundedOptions, e.unboundedOptions);
    if ("conditions" in e) eq(`scenarios.${id}.conditions`, [...new Set(s.conditions.map((m) => m.code))], e.conditions);
  }
  for (const [offerId, e] of Object.entries(exp.suppliers ?? {})) {
    const s = result.suppliers.find((x) => x.offerId === offerId)!;
    if (!e) continue;
    if ("category" in e) eq(`suppliers.${offerId}.category`, s.category, e.category);
    if ("total" in e) eq(`suppliers.${offerId}.total`, s.total.state === "known" ? s.total.value : null, e.total);
    if ("knownTotal" in e) eq(`suppliers.${offerId}.knownTotal`, s.knownTotal, e.knownTotal);
    if ("rank" in e) eq(`suppliers.${offerId}.rank`, s.rank, e.rank);
    if ("missingLines" in e) eq(`suppliers.${offerId}.missingLines`, s.missingLineIds, e.missingLines);
  }
  for (const [baseline, e] of Object.entries(exp.savings ?? {})) {
    const s = result.savings.find((x) => x.baseline === baseline)!;
    if (e === null) { eq(`savings.${baseline}.available`, s.available, false); continue; }
    eq(`savings.${baseline}`, { absolute: s.absolute, percent: s.percent }, e);
  }
  return errors;
}
