import { ArrowDown, FileSpreadsheet, FileText, TextCursorInput } from "lucide-react";
import { buildComparison } from "@/lib/domain/comparison";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { formatCzk, formatLocator, formatPercent, formatPrice, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";

const PRODUCT = "cyky-3x25";
const ORDER = ["voltana", "severka", "kabelmont"];

/**
 * The same product as three suppliers wrote it, each flowing straight down
 * into its column of the comparison. Values come from the demo fixtures.
 */
export function OfferFlow({ workspace }: { workspace: ProjectWorkspace }) {
  const row = buildComparison(workspace, {}, ORDER).rows.find((item) => item.product.id === PRODUCT);
  if (!row) return null;
  const offers = ORDER.flatMap((id) => row.offers.filter((offer) => offer.supplier.id === id));

  return (
    <div>
      <ol className="grid gap-4 md:grid-cols-3">
        {offers.map((offer) => {
          const document = workspace.documents.find((item) => item.id === offer.offer.sourceDocumentId);
          const format = document?.format ?? "pdf";
          const Icon = format === "pdf" ? FileText : format === "xlsx" ? FileSpreadsheet : TextCursorInput;
          const price = offer.line.evidence.find((item) => item.fieldName === "Cena");
          return (
            <li key={offer.line.id} className="flex flex-col">
              <div className="flex min-h-40 flex-1 flex-col rounded-xl border bg-card p-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Icon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-medium text-foreground">{offer.supplier.shortName}</span>
                  <span className="ms-auto uppercase">{format}</span>
                </div>
                <div className="mt-3 flex-1">
                  {format === "pdf" && (
                    <div className="font-serif text-sm leading-relaxed">
                      <p>{offer.line.originalDescription}</p>
                      <p className="mt-1 text-end font-medium">{price?.originalValue}</p>
                    </div>
                  )}
                  {format === "xlsx" && (
                    <table className="w-full table-fixed border-collapse text-xs">
                      <thead>
                        <tr className="bg-muted text-muted-foreground">
                          <th scope="col" className="w-[62%] border px-1.5 py-0.5 text-start font-normal">B</th>
                          <th scope="col" className="w-[12%] border px-1.5 py-0.5 text-start font-normal">D</th>
                          <th scope="col" className="border px-1.5 py-0.5 text-start font-normal">E</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="border px-1.5 py-1 align-top">{offer.line.originalDescription}</td>
                          <td className="border px-1.5 py-1 align-top">{offer.line.originalUnit}</td>
                          <td className="tabular border px-1.5 py-1 text-end align-top">{formatPrice(offer.line.originalPrice as number)}</td>
                        </tr>
                      </tbody>
                    </table>
                  )}
                  {format === "csv" && (
                    <code className="block font-mono text-xs leading-relaxed wrap-anywhere">
                      {offer.line.originalSku};{offer.line.originalDescription};{offer.line.originalUnit};
                      {(offer.line.originalPrice as number).toFixed(2).replace(".", ",")};{offer.line.minimumOrderQuantity}
                    </code>
                  )}
                </div>
                {price && (
                  <p className="tabular mt-3 border-t pt-2 text-xs text-muted-foreground">{formatLocator(price.sourceLocator)}</p>
                )}
              </div>
              <div className="flex justify-center py-2 text-muted-foreground" aria-hidden="true">
                <ArrowDown className="size-4" strokeWidth={1.75} />
              </div>
            </li>
          );
        })}
      </ol>

      <div className="overflow-hidden rounded-xl bg-card shadow-raised">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-3">
          <p className="text-sm font-medium">{row.product.canonicalName}</p>
          <p className="tabular text-table text-muted-foreground">
            Požadováno {formatQuantity(row.requirement.requiredQuantity, row.requirement.requiredUnit)}
            {row.spreadPercent !== null && <>, rozdíl cen {formatPercent(row.spreadPercent)}</>}
          </p>
        </div>
        <ul className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
          {offers.map((offer) => {
            const isBest = row.best?.line.id === offer.line.id;
            return (
              <li key={offer.line.id} className={cn("p-4", isBest && "bg-success-subtle")}>
                <p className="text-xs text-muted-foreground">
                  {offer.supplier.shortName}
                  {isBest && <span className="ms-1.5 font-medium text-success">nejnižší cena</span>}
                </p>
                <p className={cn("tabular mt-1 text-xl font-medium tracking-[-0.01em]", isBest && "text-success")}>
                  {formatCzk(offer.unitPrice as number)}/{offer.unit}
                </p>
                <p className="tabular mt-0.5 text-xs text-muted-foreground">{offer.calculation}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
