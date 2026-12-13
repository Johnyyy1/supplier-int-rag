// Compact notation for synthetic procurement cases (eval/procurement/scenarios.json)
// and its conversion to EngineInput. Used by the correctness tests and the
// evaluation runner. Defaults are deliberate and documented in the dataset header.
import type { BaseUnit } from "../../server/pipeline/units.ts";
import { CALCULATION_POLICY, standardScenarios } from "./engine.ts";
import { SOLVER_VERSION } from "./solver.ts";
import type { Charge, Currency, EngineInput, MatchState, OfferLine, Provenance, SupplierOffer, Term } from "./terms.ts";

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
