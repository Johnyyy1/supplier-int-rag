import { ArrowDown, FlaskConical } from "lucide-react";
import { RowStatusLabel } from "@/components/status";
import { offerCellContent } from "@/components/workspace/offer-state";
import { buildComparison } from "@/lib/domain/comparison";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { formatCzk, formatLocator, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";

const SHOWN_SUPPLIERS = ["severka", "voltana", "kabelmont"];
const SHOWN_PRODUCTS = ["cyky-3x25", "cyky-5x25", "jistic-b16", "cya-6", "krabice-ku68", "chranic-40"];

/** The real comparison engine over the demo project, rendered statically for the hero. */
export function ComparisonPreview({ workspace }: { workspace: ProjectWorkspace }) {
  const comparison = buildComparison(workspace, {}, SHOWN_SUPPLIERS);
  const rows = SHOWN_PRODUCTS.flatMap((id) => comparison.rows.filter((row) => row.product.id === id));
  const suppliers = workspace.suppliers.filter((supplier) => SHOWN_SUPPLIERS.includes(supplier.id));
  const evidenceRow = rows[0];
  const evidenceOffer = evidenceRow.best;
  const priceEvidence = evidenceOffer?.line.evidence.find((item) => item.fieldName === "Cena");
  const document = workspace.documents.find((item) => item.id === evidenceOffer?.offer.sourceDocumentId);

  return (
    <figure className="relative">
      <figcaption className="sr-only">Ukázka porovnávací tabulky se smyšlenými dodavateli a cenami.</figcaption>
      <div className="overflow-hidden rounded-2xl bg-card shadow-panel">
        <div className="flex items-center justify-between gap-4 border-b px-4 py-3 sm:px-5">
          <p className="min-w-0 truncate text-sm font-medium">{workspace.project.name}</p>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
            <FlaskConical className="size-3" strokeWidth={1.75} aria-hidden="true" />
            Ukázková data
          </span>
        </div>
        <table className="w-full table-fixed border-separate border-spacing-0 text-table">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="border-b px-4 py-2.5 text-start font-medium sm:px-5">Produkt</th>
              <th scope="col" className="hidden w-24 border-b px-3 py-2.5 text-end font-medium md:table-cell">Množství</th>
              {suppliers.map((supplier) => (
                <th key={supplier.id} scope="col" className="hidden w-28 border-s border-b px-3 py-2.5 text-end font-medium lg:table-cell">
                  {supplier.shortName}
                </th>
              ))}
              <th scope="col" className="best-column w-30 border-s border-b px-3 py-2.5 text-end font-medium sm:w-36">Nejnižší cena</th>
              <th scope="col" className="hidden w-32 border-s border-b px-3 py-2.5 text-start font-medium sm:table-cell">Stav</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.requirement.id}>
                <th scope="row" className="border-b px-4 py-2 text-start font-medium group-last:border-b-0 sm:px-5">
                  {row.product.canonicalName}
                  <span className="block font-mono text-xs font-normal text-muted-foreground">
                    {row.product.manufacturerPartNumber}
                  </span>
                </th>
                <td className="tabular hidden border-b px-3 py-2 text-end whitespace-nowrap md:table-cell">
                  {formatQuantity(row.requirement.requiredQuantity, row.requirement.requiredUnit)}
                </td>
                {suppliers.map((supplier) => {
                  const offer = row.offers.find((candidate) => candidate.supplier.id === supplier.id);
                  const isBest = offer && row.best?.line.id === offer.line.id;
                  const content = offer && offerCellContent(offer);
                  const isEvidence = offer && offer.line.id === evidenceOffer?.line.id;
                  return (
                    <td
                      key={supplier.id}
                      className={cn(
                        "hidden border-s border-b px-3 py-2 text-end lg:table-cell",
                        isBest && "bg-success-subtle",
                        isEvidence && "shadow-[inset_0_0_0_2px_var(--primary)]",
                      )}
                    >
                      {content ? (
                        <>
                          <span
                            className={cn(
                              "tabular flex items-center justify-end gap-1 whitespace-nowrap",
                              isBest && "font-medium text-success",
                              offer.unitPrice === null && "text-muted-foreground italic",
                            )}
                          >
                            {isBest && <ArrowDown className="size-3" strokeWidth={2.5} aria-hidden="true" />}
                            {content.primary}
                          </span>
                          {content.secondary && (
                            <span className={cn("tabular block text-xs whitespace-nowrap", content.flag ? "text-warning" : "text-muted-foreground")}>
                              {content.secondary}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">Nenabízí</span>
                      )}
                    </td>
                  );
                })}
                <td className="best-column border-s border-b px-3 py-2 text-end">
                  {row.best ? (
                    <>
                      <span className="tabular block font-medium whitespace-nowrap">
                        {formatCzk(row.best.unitPrice as number)}/{row.best.unit}
                      </span>
                      <span className="block text-xs text-muted-foreground">{row.best.supplier.shortName}</span>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">Nelze určit</span>
                  )}
                </td>
                <td className="hidden border-s border-b px-3 py-2 sm:table-cell">
                  <RowStatusLabel status={row.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-3 hidden max-w-[52ch] text-table leading-relaxed text-muted-foreground lg:block">
        Modře orámovaná cena je rozkrytá vpravo. Stejně lze dohledat každou hodnotu v tabulce.
      </p>
      {evidenceOffer && priceEvidence && document && (
        <div className="mt-3 rounded-xl bg-card p-4 shadow-panel lg:absolute lg:-end-5 lg:top-full lg:-mt-3 lg:w-[340px]">
          <p className="text-xs text-muted-foreground">Původ ceny: {evidenceRow.product.canonicalName}</p>
          <p className="tabular mt-1.5 text-sm font-medium">{evidenceOffer.calculation}</p>
          <dl className="mt-2.5 space-y-1 border-t pt-2.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Dodavatel</dt>
              <dd className="text-end">{evidenceOffer.supplier.name}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">Dokument</dt>
              <dd className="text-end wrap-anywhere">{document.filename}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Místo v dokumentu</dt>
              <dd className="text-end">{formatLocator(priceEvidence.sourceLocator)}</dd>
            </div>
          </dl>
        </div>
      )}
    </figure>
  );
}
