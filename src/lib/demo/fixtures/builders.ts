import type {
  Evidence,
  DocumentFormat,
  MatchMethod,
  Offer,
  OfferLine,
  Product,
  ProductMatch,
  PurchaseRequirement,
  ReviewOutcome,
  SourceLocator,
  SupplierDocument,
  TaxTreatment,
  Unit,
} from "../../domain/types";

export const WORKSPACE_ID = "ws-demo";
export const DEMO_REVIEWER = "Jana Nováková";

const czechPrice = new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function product(
  id: string,
  canonicalName: string,
  manufacturer: string,
  manufacturerPartNumber: string,
  ean: string | null,
  baseUnit: Unit,
  normalizedAttributes: Record<string, string> = {},
): Product {
  return { id, canonicalName, manufacturer, manufacturerPartNumber, ean, baseUnit, normalizedAttributes };
}

export function requirement(projectId: string, item: Product, requiredQuantity: number): PurchaseRequirement {
  return {
    id: `${projectId}-${item.id}`,
    projectId,
    productId: item.id,
    requiredQuantity,
    requiredUnit: item.baseUnit,
  };
}

export function byEan(): ProductMatch {
  return {
    matchMethod: "ean",
    status: "exact_match",
    explanation: "EAN v nabídce se přesně shoduje s produktem. Shoda byla schválena automaticky.",
    agreements: ["EAN", "Výrobce", "Technické parametry"],
    differences: [],
    review: null,
  };
}

export function byMpn(): ProductMatch {
  return {
    matchMethod: "manufacturer_mpn",
    status: "exact_match",
    explanation: "Výrobce a označení výrobce se přesně shodují. Shoda byla schválena automaticky.",
    agreements: ["Výrobce", "Označení výrobce", "Technické parametry"],
    differences: [],
    review: null,
  };
}

export function probable(
  explanation: string,
  agreements: string[],
  differences: string[],
  matchMethod: MatchMethod = "attributes",
): ProductMatch {
  return { matchMethod, status: "probable_match", explanation, agreements, differences, review: null };
}

export function alternative(explanation: string, agreements: string[], differences: string[]): ProductMatch {
  return {
    matchMethod: "attributes",
    status: "possible_alternative",
    explanation,
    agreements,
    differences,
    review: null,
  };
}

export function reviewed(match: ProductMatch, outcome: ReviewOutcome, reviewedAt: string): ProductMatch {
  return { ...match, review: { outcome, reviewedBy: DEMO_REVIEWER, reviewedAt } };
}

export function document(
  id: string,
  projectId: string,
  supplierId: string,
  filename: string,
  format: DocumentFormat,
  uploadedAt: string,
  processingStatus: SupplierDocument["processingStatus"] = "ready",
  processingNote: string | null = null,
): SupplierDocument {
  return { id, projectId, supplierId, filename, format, version: 1, processingStatus, processingNote, uploadedAt };
}

export function offer(
  id: string,
  projectId: string,
  supplierId: string,
  sourceDocumentId: string,
  validFrom: string,
  validUntil: string,
  shipping: Offer["shipping"],
  paymentTerms: string | null,
): Offer {
  return { id, projectId, supplierId, sourceDocumentId, validFrom, validUntil, currency: "CZK", shipping, paymentTerms };
}

const COLUMNS = {
  xlsx: { Popis: "B", Kód: "C", Jednotka: "D", Cena: "E", "Minimální odběr": "F", "Dodací lhůta": "G" },
  csv: { Popis: "popis", Kód: "kod", Jednotka: "mj", Cena: "cena", "Minimální odběr": "moq", "Dodací lhůta": "dodani" },
} as const;

type FieldName = keyof typeof COLUMNS.xlsx;

function locator(format: DocumentFormat, field: FieldName, row: number, sheet: string): SourceLocator {
  if (format === "xlsx") return { kind: "xlsx", sheet, cell: `${COLUMNS.xlsx[field]}${row}` };
  if (format === "csv") return { kind: "csv", row, column: COLUMNS.csv[field] };
  return { kind: "pdf", page: 1 + Math.floor((row - 1) / 24), row: ((row - 1) % 24) + 1 };
}

export interface LineSpec {
  req: PurchaseRequirement;
  description: string;
  sku?: string | null;
  unit: string;
  pack: number | null;
  price: number | null;
  /** How the document words the price when it isn't a number, e.g. "na dotaz". */
  priceText?: string;
  tax?: TaxTreatment;
  moq?: number | null;
  lead?: number | null;
  match: ProductMatch;
  row: number;
}

/** Builds one offer line and its field-level provenance from a compact spec. */
export function line(source: { offer: Offer; document: SupplierDocument; sheet?: string }, spec: LineSpec): OfferLine {
  const { format } = source.document;
  const sheet = source.sheet ?? "Ceník";
  const tax = spec.tax ?? "excl_vat";
  const taxLabel = tax === "incl_vat" ? "vč. DPH" : "bez DPH";
  const at = (field: FieldName) => locator(format, field, spec.row, sheet);

  const evidence: Evidence[] = [
    {
      fieldName: "Popis",
      sourceLocator: at("Popis"),
      originalValue: spec.description,
      extractedValue: spec.description,
    },
    {
      fieldName: "Cena",
      sourceLocator: at("Cena"),
      originalValue: spec.price === null ? (spec.priceText ?? "(prázdné)") : `${czechPrice.format(spec.price)} Kč/${spec.unit}`,
      extractedValue: spec.price === null ? "Neuvedeno" : `${czechPrice.format(spec.price)} Kč ${taxLabel}`,
    },
    {
      fieldName: "Jednotka",
      sourceLocator: at("Jednotka"),
      originalValue: spec.unit,
      extractedValue:
        spec.pack === null
          ? "Převod neuveden"
          : spec.unit === spec.req.requiredUnit
            ? "Bez přepočtu"
            : `1 ${spec.unit} = ${spec.pack} ${spec.req.requiredUnit}`,
    },
  ];
  if (spec.moq != null) {
    evidence.push({
      fieldName: "Minimální odběr",
      sourceLocator: at("Minimální odběr"),
      originalValue: `min. ${spec.moq} ${spec.req.requiredUnit}`,
      extractedValue: `${spec.moq} ${spec.req.requiredUnit}`,
    });
  }
  if (spec.lead != null) {
    evidence.push({
      fieldName: "Dodací lhůta",
      sourceLocator: at("Dodací lhůta"),
      originalValue: `${spec.lead} prac. dní`,
      extractedValue: `${spec.lead} pracovních dní`,
    });
  }

  return {
    id: `${source.offer.id}-${spec.req.productId}`,
    offerId: source.offer.id,
    requirementId: spec.req.id,
    originalDescription: spec.description,
    originalSku: spec.sku ?? null,
    originalUnit: spec.unit,
    packSize: spec.pack,
    originalPrice: spec.price,
    taxTreatment: tax,
    minimumOrderQuantity: spec.moq ?? null,
    leadTimeDays: spec.lead ?? null,
    match: spec.match,
    evidence,
  };
}
