/**
 * Conceptual entities from PRD §8. Original, extracted and normalized values
 * stay separate: nothing here is overwritten by a calculation, and absence is
 * always `null`, never zero (FR-04, FR-06).
 */

export type Unit = "ks" | "bal" | "m" | "kg";
export type Currency = "CZK" | "EUR";
export type TaxTreatment = "excl_vat" | "incl_vat";

export type ProjectStatus = "draft" | "needs_review" | "ready" | "completed";
/** `processing`/`ready` belong to demo fixtures; the rest is the real pipeline lifecycle. */
export type ProcessingStatus =
  | "uploaded"
  | "processing"
  | "queued"
  | "parsing"
  | "extracting"
  | "completed"
  | "needs_review"
  | "ready"
  | "failed";
export type DocumentFormat = "pdf" | "xlsx" | "csv";

export type MatchStatus =
  | "exact_match"
  | "probable_match"
  | "possible_alternative"
  | "no_match"
  | "rejected";

export type MatchMethod = "ean" | "manufacturer_mpn" | "attributes" | "fuzzy_text";
export type ReviewOutcome = "confirmed" | "rejected" | "alternative";

export interface Review {
  outcome: ReviewOutcome;
  reviewedBy: string;
  reviewedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  baseCurrency: Currency;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  /** Date offers are evaluated against, so results stay reproducible. */
  analysisDate: string;
}

export interface Supplier {
  id: string;
  workspaceId: string;
  name: string;
  shortName: string;
  email?: string;
  contactPerson?: string;
  phone?: string;
  website?: string;
  notes?: string;
}

export interface SupplierDocument {
  id: string;
  projectId: string;
  supplierId: string;
  filename: string;
  format: DocumentFormat;
  version: number;
  processingStatus: ProcessingStatus;
  processingNote: string | null;
  uploadedAt: string;
}

export interface Product {
  id: string;
  canonicalName: string;
  manufacturer: string;
  manufacturerPartNumber: string;
  ean: string | null;
  normalizedAttributes: Record<string, string>;
  baseUnit: Unit;
}

export interface PurchaseRequirement {
  id: string;
  projectId: string;
  productId: string;
  requiredQuantity: number;
  requiredUnit: Unit;
}

export type SourceLocator =
  /** `bbox` is [x0, y0, x1, y1] in PDF points from the bottom-left, when the parser knows it. */
  | { kind: "pdf"; page: number; row: number; bbox?: [number, number, number, number] }
  | { kind: "xlsx"; sheet: string; cell: string }
  | { kind: "csv"; row: number; column: string };

export interface Evidence {
  fieldName: string;
  sourceLocator: SourceLocator;
  originalValue: string;
  extractedValue: string;
}

export type ShippingTerms =
  | { status: "known"; description: string; evidence: Evidence }
  | { status: "unknown" };

export interface Offer {
  id: string;
  projectId: string;
  supplierId: string;
  sourceDocumentId: string;
  validFrom: string;
  validUntil: string;
  currency: Currency;
  shipping: ShippingTerms;
  paymentTerms: string | null;
}

export interface ProductMatch {
  matchMethod: MatchMethod;
  status: MatchStatus;
  explanation: string;
  agreements: string[];
  differences: string[];
  review: Review | null;
}

export interface OfferLine {
  id: string;
  offerId: string;
  requirementId: string;
  originalDescription: string;
  originalSku: string | null;
  originalUnit: string;
  /**
   * Required-unit quantity in one offered unit (100 for a 100 m coil). `null`
   * means the document gives no conversion, so the price cannot be compared.
   */
  packSize: number | null;
  /** `null` when the offer gives no price ("na dotaz"). Never 0. */
  originalPrice: number | null;
  taxTreatment: TaxTreatment;
  minimumOrderQuantity: number | null;
  leadTimeDays: number | null;
  match: ProductMatch;
  evidence: Evidence[];
}

/** Everything the comparison needs for one project. */
export interface ProjectWorkspace {
  project: Project;
  suppliers: Supplier[];
  documents: SupplierDocument[];
  products: Product[];
  requirements: PurchaseRequirement[];
  offers: Offer[];
  offerLines: OfferLine[];
}
