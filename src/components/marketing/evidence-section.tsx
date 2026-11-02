import { offerCellContent } from "@/components/workspace/offer-state";
import { buildComparison, type EvaluatedOffer } from "@/lib/domain/comparison";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { formatCzk, formatLocator, formatQuantity } from "@/lib/format";
import { EvidenceDemo, type EvidenceCell, type EvidenceRow } from "./evidence-demo";

const SUPPLIERS = ["severka", "voltana", "kabelmont"];
const PRODUCTS = ["cyky-3x25", "cyky-5x25", "jistic-b16", "cya-6", "krabice-ku68"];

/** The document row as written, with the price picked out. */
function sourceOf(offer: EvaluatedOffer, format: EvidenceCell["format"], value: string) {
  const { originalDescription: description, originalSku: sku, originalUnit: unit, minimumOrderQuantity: moq } = offer.line;
  if (format === "csv") {
    return { before: `${sku ?? ""};${description};${unit};`, value, after: `;${moq ?? ""}` };
  }
  return { before: `${description}  ${unit}  `, value, after: "" };
}

function toCell(offer: EvaluatedOffer, workspace: ProjectWorkspace, isBest: boolean): EvidenceCell {
  const document = workspace.documents.find((item) => item.id === offer.offer.sourceDocumentId);
  const content = offerCellContent(offer);
  const price = offer.line.evidence.find((item) => item.fieldName === "Cena");
  const unit = offer.line.evidence.find((item) => item.fieldName === "Jednotka");
  const format = document?.format ?? "pdf";
  const raw = offer.line.originalPrice === null
    ? price?.originalValue ?? ""
    : formatCzk(offer.line.originalPrice).replace(" Kč", "");
  // Only what changes this number's meaning: not every absent field of the offer.
  const unknowns = offer.unknowns.filter((item) => /Cena|převod|Náklady/.test(item));
  return {
    id: offer.line.id,
    supplier: offer.supplier.shortName,
    supplierName: offer.supplier.name,
    primary: content.primary,
    secondary: content.secondary ?? undefined,
    flag: Boolean(content.flag),
    isBest,
    isNumber: offer.unitPrice !== null,
    state: offer.state,
    filename: document?.filename ?? "",
    format,
    locator: price ? formatLocator(price.sourceLocator) : "",
    source: sourceOf(offer, format, raw),
    originalPrice: price?.originalValue ?? "",
    originalUnit: offer.line.originalUnit,
    conversion: unit?.extractedValue ?? "",
    normalized: offer.unitPrice === null ? content.primary : `${formatCzk(offer.unitPrice)}/${offer.unit}`,
    calculation: offer.calculation,
    unknowns,
  };
}

export function EvidenceSection({ workspace }: { workspace: ProjectWorkspace }) {
  const { rows, suppliers } = buildComparison(workspace, {}, SUPPLIERS);
  const shown: EvidenceRow[] = PRODUCTS.flatMap((id) => rows.filter((row) => row.product.id === id)).map((row) => ({
    id: row.requirement.id,
    name: row.product.canonicalName,
    quantity: formatQuantity(row.requirement.requiredQuantity, row.requirement.requiredUnit),
    cells: suppliers.map(({ supplier }) => {
      const offer = row.offers.find((item) => item.supplier.id === supplier.id);
      return offer ? toCell(offer, workspace, row.best?.line.id === offer.line.id) : null;
    }),
  }));
  const initial = rows.find((row) => row.product.id === PRODUCTS[0])?.best?.line.id as string;

  return (
    <section id="dukazy" className="si-l-section si-l-proof" aria-labelledby="proof-title">
      <div className="si-l-wrap">
        <p className="si-l-eyebrow">Dohledatelnost</p>
        <h2 id="proof-title" className="si-l-display">Každé číslo má svůj zdroj.</h2>
        <p className="si-l-lede si-l-proofLede">
          Podívejte se, odkud cena pochází, jak byla přepočítána a které údaje ještě potřebují ověřit.
        </p>
        <EvidenceDemo rows={shown} suppliers={suppliers.map(({ supplier }) => supplier.shortName)} initial={initial} />
        <p className="si-l-hint">Vyberte libovolnou cenu v tabulce. Co nabídka neuvádí, nedopočítáváme.</p>
      </div>
    </section>
  );
}
