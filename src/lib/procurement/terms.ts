// Milestone 2.1 contract: the procurement facts a future comparison engine may read.
// Interfaces only. No comparison, ranking or totals are computed in this cycle.
import type { BaseUnit, CURRENCIES } from "../../server/pipeline/units.ts";

export type Currency = (typeof CURRENCIES)[number];

/** Where a fact came from. A comparison may only cite facts that carry one. */
export type Provenance =
  | { kind: "cell"; documentVersionId: string; cellId: string; text: string }
  | { kind: "review"; documentVersionId: string; reviewEventId: string }
  | { kind: "request"; requestVersionId: string; lineId: string }
  | { kind: "match_decision"; decisionId: string };

/**
 * A fact is either known, with its evidence, or explicitly unknown with a reason.
 * There is no default: a missing price is never 0, a missing VAT basis is never "excl".
 */
export type Term<T> =
  | { state: "known"; value: T; provenance: Provenance; inferred: boolean }
  | { state: "unknown"; reason: "not_stated" | "unreadable" | "ambiguous" | "rejected_in_review" };

export const known = <T>(value: T, provenance: Provenance, inferred = false): Term<T> => ({ state: "known", value, provenance, inferred });
export const unknown = <T>(reason: Extract<Term<T>, { state: "unknown" }>["reason"] = "not_stated"): Term<T> => ({ state: "unknown", reason });
/** The value only when it is stated and a person or the source confirms it; inferred values do not count. */
export const confirmedValue = <T>(t: Term<T>): T | null => (t.state === "known" && !t.inferred ? t.value : null);

/** Decimal amounts are strings (see `server/pipeline/numbers.ts`); floats never carry money. */
export type Decimal = string;
export interface Quantity { amount: Decimal; unit: BaseUnit }

/** One line of a structured purchase request (versioned; edited by people, not models). */
export interface PurchaseRequestLine {
  id: string;
  description: string;
  /** Confirmed canonical product, when the buyer has chosen one. */
  productId: string | null;
  quantity: Term<Quantity>;
  requiredBy: Term<string>; // ISO date
  allowSubstitutes: boolean;
}

export interface PurchaseRequest {
  id: string;
  projectId: string;
  version: number;
  lines: PurchaseRequestLine[];
}

/** The commercial terms of one supplier line, as reviewed. Identity lives in the product model, not here. */
export interface OfferTerms {
  supplierProductId: string;
  /** Unit price as stated, before conversion. */
  unitPrice: Term<Decimal>;
  priceUnit: Term<Quantity>; // the price is per this quantity, e.g. 100 m
  currency: Term<Currency>;
  vatBasis: Term<"excl" | "incl">;
  vatRate: Term<Decimal>;
  packaging: Term<Quantity>;
  minimumOrder: Term<Quantity>;
  discounts: Term<{ fromQuantity: Quantity; percent: Decimal }[]>;
  deliveryDays: Term<number>;
  availability: Term<"in_stock" | "on_order" | "unavailable">;
  validUntil: Term<string>; // ISO date
}

/**
 * What the M2.1 comparison engine will produce for one request line and one offer.
 * Declared now so matching, review and the UI agree on the shape; not implemented.
 */
export type LineComparison =
  | { state: "comparable"; requestLineId: string; offer: OfferTerms; total: Term<Decimal>; currency: Currency; vatBasis: "excl" | "incl" }
  | { state: "not_comparable"; requestLineId: string; offer: OfferTerms; reasons: ("unit_mismatch" | "missing_price" | "unconfirmed_match" | "currency" | "vat_unknown")[] };
