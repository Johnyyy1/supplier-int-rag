import { buildComparison, type OfferState, type RowStatus } from "./domain/comparison.ts";
import type { ProjectWorkspace, ReviewOutcome } from "./domain/types";

/**
 * Landing-page scenarios. Every number comes from the comparison engine over
 * the demo project, so the marketing demos cannot drift from the product rules.
 */

function rowOf(workspace: ProjectWorkspace, productId: string, supplierIds: readonly string[], decisions = {}) {
  const row = buildComparison(workspace, decisions, supplierIds).rows.find((item) => item.product.id === productId);
  if (!row) throw new Error(`Demo project has no requirement for ${productId}`);
  return row;
}

export interface CostOffer {
  supplier: string;
  unitPrice: number;
  orderQuantity: number;
  lineTotal: number;
  minimumOrderQuantity: number | null;
  moqRaisesQuantity: boolean;
  shipping: string | null;
  isLowestUnit: boolean;
  isLowestTotal: boolean;
}

/** The same offers at different required quantities: only the requirement changes. */
export function costScenarios(
  workspace: ProjectWorkspace,
  productId: string,
  quantities: readonly number[],
  supplierIds: readonly string[],
) {
  return quantities.map((quantity) => {
    const scoped = {
      ...workspace,
      requirements: workspace.requirements.map((item) =>
        item.productId === productId ? { ...item, requiredQuantity: quantity } : item,
      ),
    };
    const offers = rowOf(scoped, productId, supplierIds).offers.filter((offer) => offer.state === "comparable");
    const lowestUnit = Math.min(...offers.map((offer) => offer.unitPrice as number));
    const lowestTotal = Math.min(...offers.map((offer) => offer.lineTotal as number));
    return {
      quantity,
      offers: offers.map(
        (offer): CostOffer => ({
          supplier: offer.supplier.shortName,
          unitPrice: offer.unitPrice as number,
          orderQuantity: offer.orderQuantity as number,
          lineTotal: offer.lineTotal as number,
          minimumOrderQuantity: offer.line.minimumOrderQuantity,
          moqRaisesQuantity: offer.moqRaisesQuantity,
          shipping: offer.offer.shipping.status === "known" ? offer.offer.shipping.description : null,
          isLowestUnit: offer.unitPrice === lowestUnit,
          isLowestTotal: offer.lineTotal === lowestTotal,
        }),
      ),
    };
  });
}

export type ReviewChoice = "pending" | Extract<ReviewOutcome, "confirmed" | "rejected">;

export interface ReviewOffer {
  supplier: string;
  state: OfferState;
  unitPrice: number | null;
  sourceText: string | null;
  isBest: boolean;
}

/** One row under each review decision, computed exactly as the workspace computes it. */
export function reviewScenarios(
  workspace: ProjectWorkspace,
  productId: string,
  lineId: string,
  supplierIds: readonly string[],
) {
  const scenario = (choice: ReviewChoice) => {
    const decisions =
      choice === "pending"
        ? {}
        : { [lineId]: { outcome: choice, reviewedBy: "Ukázka", reviewedAt: workspace.project.analysisDate } };
    const row = rowOf(workspace, productId, supplierIds, decisions);
    return {
      status: row.status as RowStatus,
      offers: row.offers.map(
        (offer): ReviewOffer => ({
          supplier: offer.supplier.shortName,
          state: offer.state,
          unitPrice: offer.unitPrice,
          sourceText: offer.line.evidence.find((item) => item.fieldName === "Cena")?.originalValue ?? null,
          isBest: row.best?.line.id === offer.line.id,
        }),
      ),
    };
  };
  return { pending: scenario("pending"), confirmed: scenario("confirmed"), rejected: scenario("rejected") };
}
