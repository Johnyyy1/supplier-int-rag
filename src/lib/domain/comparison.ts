import { formatPrice as czk, formatQuantity } from "../format.ts";
import type {
  Currency,
  Offer,
  OfferLine,
  Product,
  ProjectWorkspace,
  PurchaseRequirement,
  Review,
  ShippingTerms,
  Supplier,
  Unit,
} from "./types";

/**
 * Deterministic comparison engine (PRD §9 stage 6). Pure functions only: same
 * inputs and review decisions always give the same result.
 */

// shortcut: single Czech base VAT rate, replace with the per-document rate once extraction exists.
const VAT_RATE = 0.21;

export type OfferState =
  | "comparable" // verified match, valid offer, known price and unit
  | "pending_match" // price known but product identity awaits a human
  | "expired" // offer validity ended before the analysis date
  | "missing_price"
  | "incompatible_unit" // no documented conversion to the required unit
  | "foreign_currency" // no documented exchange rate
  | "alternative"
  | "rejected";

export type RowStatus = "verified" | "needs_review" | "incomplete" | "unmatched";

export interface EvaluatedOffer {
  line: OfferLine;
  offer: Offer;
  supplier: Supplier;
  review: Review | null;
  state: OfferState;
  /** Net price per required unit; `null` when it cannot be calculated. */
  unitPrice: number | null;
  unit: Unit;
  /** Human-checkable derivation of `unitPrice`. */
  calculation: string | null;
  /** Quantity actually bought once MOQ and pack size apply. */
  orderQuantity: number | null;
  lineTotal: number | null;
  moqRaisesQuantity: boolean;
  unknowns: string[];
}

export interface ComparisonRow {
  requirement: PurchaseRequirement;
  product: Product;
  offers: EvaluatedOffer[];
  best: EvaluatedOffer | null;
  /** Highest vs lowest comparable unit price, in percent of the lowest. */
  spreadPercent: number | null;
  /** The same spread in money at the required quantity. */
  spreadTotal: number | null;
  /** A cheaper price exists but its match is not verified yet. */
  cheaperPending: EvaluatedOffer | null;
  status: RowStatus;
}

export interface SupplierSummary {
  supplier: Supplier;
  offer: Offer | null;
  comparableCount: number;
  bestCount: number;
  pendingCount: number;
  /** Sum of calculable lines only; a floor unless `isComplete`. */
  knownTotal: number;
  isComplete: boolean;
  shipping: ShippingTerms | null;
  expired: boolean;
}

export interface Comparison {
  rows: ComparisonRow[];
  suppliers: SupplierSummary[];
  counts: {
    pendingMatches: number;
    unmatched: number;
    missingPrices: number;
    incompatibleUnits: number;
    expiredOffers: number;
    unknownShipping: number;
    rowsToReview: number;
    verified: number;
  };
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function netPrice(line: OfferLine) {
  if (line.originalPrice === null) return null;
  return line.taxTreatment === "incl_vat" ? line.originalPrice / (1 + VAT_RATE) : line.originalPrice;
}

function isMatchVerified(line: OfferLine, review: Review | null) {
  return review?.outcome === "confirmed" || line.match.status === "exact_match";
}

function stateOf(
  line: OfferLine,
  offer: Offer,
  review: Review | null,
  baseCurrency: Currency,
  analysisDate: string,
): OfferState {
  if (review?.outcome === "rejected" || (!review && line.match.status === "rejected")) return "rejected";
  if (review?.outcome === "alternative" || (!review && line.match.status === "possible_alternative")) {
    return "alternative";
  }
  if (line.originalPrice === null) return "missing_price";
  if (line.packSize === null) return "incompatible_unit";
  if (offer.currency !== baseCurrency) return "foreign_currency";
  if (offer.validUntil < analysisDate) return "expired";
  return isMatchVerified(line, review) ? "comparable" : "pending_match";
}

export function evaluateOffer(
  line: OfferLine,
  offer: Offer,
  supplier: Supplier,
  requirement: PurchaseRequirement,
  review: Review | null,
  baseCurrency: Currency,
  analysisDate: string,
): EvaluatedOffer {
  const state = stateOf(line, offer, review, baseCurrency, analysisDate);
  const net = netPrice(line);
  const canCalculate = net !== null && line.packSize !== null && offer.currency === baseCurrency;

  let unitPrice: number | null = null;
  let calculation: string | null = null;
  let orderQuantity: number | null = null;
  let lineTotal: number | null = null;
  let moqRaisesQuantity = false;

  if (canCalculate) {
    const packSize = line.packSize as number;
    unitPrice = net / packSize;
    const needed = Math.max(requirement.requiredQuantity, line.minimumOrderQuantity ?? 0);
    orderQuantity = Math.ceil(needed / packSize) * packSize;
    lineTotal = roundMoney(orderQuantity * unitPrice);
    moqRaisesQuantity = needed > requirement.requiredQuantity;
    const vat = line.taxTreatment === "incl_vat" ? ` ÷ 1,21 (DPH)` : "";
    const pack = packSize === 1 ? "" : ` ÷ ${formatQuantity(packSize, requirement.requiredUnit)}`;
    calculation =
      vat || pack
        ? `${czk(line.originalPrice as number)} Kč${vat}${pack} = ${czk(unitPrice)} Kč/${requirement.requiredUnit}`
        : `${czk(unitPrice)} Kč/${requirement.requiredUnit} bez přepočtu`;
  }

  const unknowns: string[] = [];
  if (line.originalPrice === null) unknowns.push("Cena není v nabídce uvedena.");
  if (line.packSize === null) {
    unknowns.push(`Nabídka neuvádí převod z jednotky „${line.originalUnit}“ na ${requirement.requiredUnit}.`);
  }
  if (offer.currency !== baseCurrency) unknowns.push(`Pro měnu ${offer.currency} chybí kurz a datum.`);
  if (offer.shipping.status === "unknown") unknowns.push("Náklady na dopravu nejsou uvedeny.");
  if (line.leadTimeDays === null) unknowns.push("Dodací lhůta není uvedena.");
  if (line.minimumOrderQuantity === null) unknowns.push("Minimální odběr není uveden.");
  if (!line.originalSku) unknowns.push("Nabídka neuvádí kód výrobku.");

  return {
    line,
    offer,
    supplier,
    review,
    state,
    unitPrice: unitPrice === null ? null : roundMoney(unitPrice),
    unit: requirement.requiredUnit,
    calculation,
    orderQuantity,
    lineTotal,
    moqRaisesQuantity,
    unknowns,
  };
}

function rowStatus(offers: EvaluatedOffer[], best: EvaluatedOffer | null): RowStatus {
  if (offers.some((offer) => offer.state === "pending_match")) return "needs_review";
  const hasCandidate = offers.some((offer) => offer.state !== "rejected" && offer.state !== "alternative");
  if (!hasCandidate) return "unmatched";
  // Expired and alternative offers stay visible but are excluded, so they do not block a verified result.
  const blocking: OfferState[] = ["missing_price", "incompatible_unit", "foreign_currency"];
  return !best || offers.some((offer) => blocking.includes(offer.state)) ? "incomplete" : "verified";
}

export function buildComparison(
  workspace: ProjectWorkspace,
  decisions: Record<string, Review> = {},
  supplierIds?: readonly string[],
): Comparison {
  const { project, requirements, products, offers, offerLines } = workspace;
  const suppliers = supplierIds
    ? workspace.suppliers.filter((supplier) => supplierIds.includes(supplier.id))
    : workspace.suppliers;

  const rows = requirements.map((requirement): ComparisonRow => {
    const product = products.find((candidate) => candidate.id === requirement.productId);
    if (!product) throw new Error(`Requirement ${requirement.id} references a missing product`);

    const evaluated = offerLines
      .filter((line) => line.requirementId === requirement.id)
      .flatMap((line) => {
        const offer = offers.find((candidate) => candidate.id === line.offerId);
        const supplier = offer && suppliers.find((candidate) => candidate.id === offer.supplierId);
        if (!offer || !supplier) return [];
        const review = decisions[line.id] ?? line.match.review;
        return [
          evaluateOffer(line, offer, supplier, requirement, review, project.baseCurrency, project.analysisDate),
        ];
      });

    const comparable = evaluated
      .filter((offer) => offer.state === "comparable" && offer.unitPrice !== null)
      .sort((a, b) => (a.unitPrice as number) - (b.unitPrice as number));

    const best = comparable[0] ?? null;
    const highest = comparable.at(-1) ?? null;
    const hasSpread = best && highest && comparable.length > 1;
    const lowest = best?.unitPrice ?? null;

    const cheaperPending =
      evaluated
        .filter(
          (offer) =>
            offer.state === "pending_match" &&
            offer.unitPrice !== null &&
            (lowest === null || offer.unitPrice < lowest),
        )
        .sort((a, b) => (a.unitPrice as number) - (b.unitPrice as number))[0] ?? null;

    return {
      requirement,
      product,
      offers: evaluated,
      best,
      spreadPercent: hasSpread
        ? roundMoney((((highest.unitPrice as number) - (lowest as number)) / (lowest as number)) * 100)
        : null,
      spreadTotal: hasSpread
        ? roundMoney(((highest.unitPrice as number) - (lowest as number)) * requirement.requiredQuantity)
        : null,
      cheaperPending,
      status: rowStatus(evaluated, best),
    };
  });

  const allOffers = rows.flatMap((row) => row.offers);
  const countState = (state: OfferState) => allOffers.filter((offer) => offer.state === state).length;

  const summaries = suppliers.map((supplier): SupplierSummary => {
    const offer = offers.find((candidate) => candidate.supplierId === supplier.id) ?? null;
    const own = allOffers.filter((candidate) => candidate.supplier.id === supplier.id);
    const comparableOffers = own.filter((candidate) => candidate.state === "comparable");
    return {
      supplier,
      offer,
      comparableCount: comparableOffers.length,
      bestCount: rows.filter((row) => row.best?.supplier.id === supplier.id).length,
      pendingCount: own.filter((candidate) => candidate.state === "pending_match").length,
      knownTotal: roundMoney(comparableOffers.reduce((sum, candidate) => sum + (candidate.lineTotal ?? 0), 0)),
      // Unknown shipping keeps the sum a floor: it is not treated as free (FR-06).
      isComplete: comparableOffers.length === rows.length && offer?.shipping.status === "known",
      shipping: offer?.shipping ?? null,
      expired: offer ? offer.validUntil < project.analysisDate : false,
    };
  });

  return {
    rows,
    suppliers: summaries,
    counts: {
      pendingMatches: countState("pending_match"),
      unmatched: rows.filter((row) => row.status === "unmatched").length,
      missingPrices: countState("missing_price"),
      incompatibleUnits: countState("incompatible_unit"),
      expiredOffers: countState("expired"),
      unknownShipping: offers.filter(
        (offer) => offer.shipping.status === "unknown" && suppliers.some((s) => s.id === offer.supplierId),
      ).length,
      rowsToReview: rows.filter((row) => row.status !== "verified").length,
      verified: rows.filter((row) => row.status === "verified").length,
    },
  };
}
