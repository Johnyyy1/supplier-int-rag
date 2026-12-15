// Milestone 2.1 contract: the procurement facts the decision engine reads and
// the result it produces. Shared by the engine (pure), the server, the UI, the
// XLSX export and the read-only Copilot tools, so none of them re-derives a number.
import type { BaseUnit, CURRENCIES } from "../../server/pipeline/units.ts";

export type Currency = (typeof CURRENCIES)[number];

/** Where a fact came from. A comparison may only cite facts that carry one. */
export type Provenance =
  | { kind: "cell"; documentVersionId: string; cellId: string | null; text: string | null; locator?: string | null }
  | { kind: "review"; documentVersionId: string; field: string; actor: string | null; reviewedAt: string | null }
  | { kind: "request"; requestVersionId: string; lineId: string }
  | { kind: "match_decision"; decisionId: string | null; status: string }
  | { kind: "offer_terms"; offerTermsId: string; actor: string; note: string }
  /** Approved commercial terms extracted from supplier documents (M2.2). Several ids = several agreeing sources. */
  | { kind: "commercial_term"; termIds: string[]; documentVersionIds: string[]; excerpt: string; locator: string | null };

/**
 * A fact is either known, with its evidence, or explicitly unknown with a reason.
 * There is no default: a missing price is never 0, a missing VAT basis is never "excl".
 */
export type Term<T> =
  | { state: "known"; value: T; provenance: Provenance; inferred: boolean }
  | { state: "unknown"; reason: "not_stated" | "unreadable" | "ambiguous" | "rejected_in_review" | "conflicting" | "pending_review"; detail?: string };

export const known = <T>(value: T, provenance: Provenance, inferred = false): Term<T> => ({ state: "known", value, provenance, inferred });
export const unknown = <T>(reason: Extract<Term<T>, { state: "unknown" }>["reason"] = "not_stated"): Term<T> => ({ state: "unknown", reason });
/** The value only when it is stated and a person or the source confirms it; inferred values do not count. */
export const confirmedValue = <T>(t: Term<T>): T | null => (t.state === "known" && !t.inferred ? t.value : null);

/** Decimal amounts are strings (see `server/pipeline/numbers.ts`); floats never carry money. */
export type Decimal = string;
export interface Quantity { amount: Decimal; unit: BaseUnit }
export type PriceBasis = "net" | "gross";
export type VatBasis = "excl" | "incl";

// --- request ---------------------------------------------------------------

export interface RequestLine {
  /** Stable across versions of the request, so comparisons can cite it. */
  id: string;
  productId: string;
  /** Canonical product name when the line was written; the product id is authoritative. */
  description: string;
  quantity: Decimal;
  unit: BaseUnit;
  requiredBy: string | null; // ISO date
  /** Attributes an offer must verifiably have, e.g. { attribute: "color", value: "white" }. */
  specifications: { attribute: string; value: string }[];
  /** Supplier the buyer currently buys this line from (existing-allocation baseline). */
  currentSupplierId: string | null;
}

export interface ExchangeRate { from: Currency; to: Currency; rate: Decimal; source: string; asOf: string }

/** Everything a version of a procurement request says. Versions are immutable. */
export interface RequestPayload {
  currency: Currency;
  priceBasis: PriceBasis;
  lines: RequestLine[];
  preferredSupplierIds: string[];
  excludedSupplierIds: string[];
  maxSuppliers: number | null;
  /** Cross-currency totals only with an explicit rate, source and date. */
  exchangeRates: ExchangeRate[];
  baselineSupplierId: string | null;
  historicalCost: { amount: Decimal; currency: Currency; priceBasis: PriceBasis; source: string; date: string } | null;
}

// --- offers ------------------------------------------------------------------

/** A charge as stated by a supplier, in the offer's currency. `null` (as a known value) = explicitly none. */
export interface Charge { amount: Decimal; vat: VatBasis; vatRate: Decimal | null }

export type MatchState = "confirmed" | "auto_linked" | "distinct" | "pending" | "unmatched" | "candidate";

/** One reviewed offer line, as the engine sees it. Identity lives in the product model, prices here. */
export interface OfferLine {
  /** `${offerId}:${sourceRowId}` */
  id: string;
  offerId: string;
  sourceRowId: string;
  supplierProductId: string | null;
  /** Canonical product this line is (or, for candidates, might be) an offer for. */
  productId: string | null;
  match: { state: MatchState; provenance: Provenance; explanation: string | null };
  /** Every field of the line was approved in review. */
  approved: boolean;
  description: string;
  attributes: Record<string, { value: string; trusted: boolean }>;
  /** The line's own unit (MOQ is stated in it). */
  unit: BaseUnit | null;
  unitPrice: Term<Decimal>;
  /** The price is per this quantity, e.g. 100 m. */
  priceBasis: Term<Quantity>;
  currency: Term<Currency>;
  vatBasis: Term<VatBasis>;
  vatRate: Term<Decimal>;
  /** Physical package: purchases are whole packages. */
  packaging: Term<Quantity>;
  minimumOrder: Term<Decimal>;
  deliveryDays: Term<number>;
  /** In price-basis units. From supplier terms entered in review; unknown by default. */
  availableQuantity: Term<Decimal>;
  /** Quantity breaks: from `fromQuantity` (price-basis units) the price per basis is `unitPrice`. */
  discounts: { fromQuantity: Decimal; unitPrice: Decimal; provenance: Provenance }[];
}

/** One supplier document = one offer with its own order-level terms. */
export interface SupplierOffer {
  id: string; // document version id
  documentId: string;
  runId: string;
  supplierId: string;
  supplierName: string;
  filename: string;
  /** The offer header (currency, validity, VAT statement) was approved in review. */
  approved: boolean;
  currency: Term<Currency>;
  validUntil: Term<string>;
  deliveryFee: Term<Charge | null>;
  /** Goods value from which delivery is free. Known null = no such threshold. */
  freeDeliveryFrom: Term<Charge | null>;
  orderFee: Term<Charge | null>;
  minimumOrderValue: Term<Charge | null>;
  offerTermsId: string | null;
  /** Free text from the document, shown as evidence next to the structured terms. */
  deliveryTermsText: string | null;
  paymentTermsText: string | null;
  /**
   * M2.2, present only when the offer has extracted commercial terms (so inputs
   * without them hash as before): approved terms that could not be applied
   * exactly, conflicts and restrictions. Any non-info condition of an offer in
   * an allocation makes that allocation conditional.
   */
  conditions?: Missing[];
  /** Every extracted term considered for this offer and what happened to it, for explanations. */
  commercialTerms?: { policy: string; facts: AppliedFact[] };
}

export interface AppliedFact {
  documentId?: string;
  termId: string;
  type: string;
  status: string;
  summary: string;
  scope: string;
  documentVersionId: string;
  excerpt: string;
  locator: string | null;
  /** True when the engine uses it as a number; false with a reason otherwise. */
  applied: boolean;
  reason: "applied" | "pending_review" | "rejected" | "expired" | "not_yet_valid" | "conflict" | "unresolved" | "information" | "superseded_by_line" | "not_applicable";
  offerLineId?: string;
}

export interface ScenarioSpec {
  id: string;
  label: string;
  maxSuppliers: number | null;
  onlySupplierIds: string[] | null;
  excludeSupplierIds: string[];
}

export interface EngineInput {
  policy: string;
  /** Comparison date (Europe/Prague) used for offer validity. Part of the input, so a rerun on another day is a new comparison. */
  asOf: string;
  request: { id: string; versionId: string; version: number; projectId: string; name: string } & RequestPayload;
  offers: SupplierOffer[];
  lines: OfferLine[];
  scenarios: ScenarioSpec[];
  solver: { timeLimitMs: number; nodeLimit: number; maxAlternatives: number; version: string };
}

// --- result ------------------------------------------------------------------

export type Amount = { state: "known"; value: Decimal } | { state: "unknown"; missing: string[] };

export type ExclusionCode =
  | "match_not_confirmed" | "line_not_approved" | "offer_not_approved" | "offer_expired" | "supplier_excluded"
  | "price_missing" | "unit_incompatible" | "currency_unknown" | "currency_no_rate" | "spec_mismatch" | "spec_unverified"
  | "late_delivery" | "insufficient_availability" | "invalid_terms";

/** A fact the calculation needed but does not have. `price`: could change a total; `feasibility`: could make an allocation invalid. */
export interface Missing {
  code: string;
  impact: "price" | "feasibility" | "info";
  message: string;
  offerId: string;
  offerLineId?: string;
  requestLineId?: string;
  /** Set when the fact is unknown because sources disagree, or because a proposal still waits for review. */
  reason?: "conflicting" | "pending_review";
  /** Extracted commercial terms behind this entry (links to their review). */
  termIds?: string[];
  /** An unmodeled condition that could make this offer cheaper (e.g. an order-value discount). */
  mayLower?: boolean;
}

export interface Evidence { label: string; provenance: Provenance; value: string | null }

/** One way to buy one request line from one offer line, at one purchase quantity. */
export interface LineOption {
  key: string;
  requestLineId: string;
  offerLineId: string;
  offerId: string;
  supplierId: string;
  original: { unitPrice: Decimal; basisQuantity: Decimal; basisUnit: BaseUnit; currency: Currency; vat: VatBasis | null; vatRate: Decimal | null; packaging: Quantity | null; minimumOrder: Decimal | null; tier: Decimal | null };
  requested: Decimal;
  /** Purchased quantity in the request unit, after packages, MOQ and (if cheaper) a discount tier. */
  quantity: Decimal;
  surplus: Decimal;
  packages: Decimal | null;
  /** Price per one request unit in the request currency and price basis (6 places, display only). */
  unitPrice: Amount;
  /** Authoritative line total in the request currency and basis, rounded once to 0.01. */
  total: Amount;
  /** When the total is unknown: a valid lower bound (e.g. net amount when only the VAT rate for a gross comparison is missing), or null if none exists. */
  lowerBound: Decimal | null;
  implications: string[];
  steps: string[];
  missing: Missing[];
  evidence: Evidence[];
}

export interface Exclusion { requestLineId: string; offerLineId: string; offerId: string; supplierId: string; description: string; reasons: { code: ExclusionCode; message: string }[] }

export interface LineResult {
  requestLineId: string;
  productId: string;
  description: string;
  quantity: Decimal;
  unit: BaseUnit;
  /** Per offer line: the cheapest purchase quantity for that line alone (tier alternatives are in the scenarios). */
  options: LineOption[];
  excluded: Exclusion[];
  lowest:
    | { state: "verified"; optionKeys: string[]; total: Decimal }
    | { state: "conditional"; optionKeys: string[]; total: Decimal; reason: string }
    | { state: "none"; reason: string };
  lowestUnitPrice: string[];
}

export type SupplierCategory = "complete" | "complete_unknown_terms" | "partial" | "below_minimum" | "ineligible";
export interface SupplierResult {
  offerId: string;
  supplierId: string;
  supplierName: string;
  filename: string;
  category: SupplierCategory;
  coveredLineIds: string[];
  missingLineIds: string[];
  allocation: string[];
  goods: Amount;
  delivery: Amount;
  orderFee: Amount;
  total: Amount;
  /** Sum of the known parts; a lower bound of the total when parts are unknown. */
  knownTotal: Decimal | null;
  minimumOrderValue: Amount;
  rank: number | null;
  missing: Missing[];
}

export type ScenarioStatus = "optimal" | "feasible_not_proven_optimal" | "infeasible" | "insufficient_information" | "timeout";
export interface Allocation { requestLineId: string; optionKey: string; offerId: string; supplierId: string; quantity: Decimal; surplus: Decimal; total: Decimal }
export interface ScenarioResult {
  id: string;
  label: string;
  spec: ScenarioSpec;
  status: ScenarioStatus;
  /** verified: every number is known and no unknown term could produce a cheaper allocation. */
  verification: "verified" | "conditional" | null;
  allocation: Allocation[];
  totals: { goods: Decimal; delivery: Decimal; fees: Decimal; total: Decimal } | null;
  supplierIds: string[];
  offerIds: string[];
  conditions: Missing[];
  /** Lower bound with unknown non-negative costs at zero. Cheaper than the verified result = unknowns could reverse the ranking. */
  optimistic: { total: Decimal; allocation: Allocation[]; dependsOn: Missing[] } | null;
  unboundedOptions: number;
  solver: { status: string; nodes: number; proof: string; alternatives: Allocation[][] };
  explanation: string;
}

export interface Saving {
  baseline: "single_supplier" | "selected_supplier" | "historical" | "current_allocation";
  label: string;
  scenarioId: string;
  available: boolean;
  reason: string | null;
  baselineTotal: Decimal | null;
  scenarioTotal: Decimal | null;
  absolute: Decimal | null;
  percent: Decimal | null;
  conditional: boolean;
  notes: string[];
}

export interface ComparisonResult {
  policy: string;
  asOf: string;
  currency: Currency;
  priceBasis: PriceBasis;
  lines: LineResult[];
  suppliers: SupplierResult[];
  scenarios: ScenarioResult[];
  savings: Saving[];
  missing: Missing[];
  assumptions: string[];
  /** Overall: is there a verified recommendation, and what limits it. */
  summary: { recommendedScenarioId: string | null; status: ScenarioStatus | null; verification: "verified" | "conditional" | null; headline: string; warnings: string[] };
}
