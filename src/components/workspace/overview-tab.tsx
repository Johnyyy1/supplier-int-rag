import { BasisTag } from "@/components/ui/money";
import { ChevronRight } from "lucide-react";
import { Status } from "@/components/status";
import type { Comparison, SupplierSummary } from "@/lib/domain/comparison";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { ITEMS, countOf, formatDate, formatWholeCzk, plural } from "@/lib/format";
import { CircleAlert, CircleCheck, Clock } from "lucide-react";

function TermsCell({ summary }: { summary: SupplierSummary }) {
  if (summary.expired && summary.offer) {
    return <Status icon={Clock} tone="warning">Prošlá {formatDate(summary.offer.validUntil)}</Status>;
  }
  if (summary.shipping?.status === "unknown") {
    return <Status icon={CircleAlert} tone="warning">Doprava neznámá</Status>;
  }
  return summary.shipping ? (
    <span className="text-muted-foreground">{summary.shipping.description}</span>
  ) : (
    <span className="text-muted-foreground">Bez nabídky</span>
  );
}

export function OverviewTab({
  workspace,
  comparison,
  onOpenTab,
}: {
  workspace: ProjectWorkspace;
  comparison: Comparison;
  onOpenTab: (tab: string) => void;
}) {
  const { rows, suppliers, counts } = comparison;
  const todo = [
    counts.pendingMatches > 0 && {
      label: `${counts.pendingMatches} ${plural(counts.pendingMatches, { one: "shoda čeká", few: "shody čekají", other: "shod čeká" })} na ověření`,
      tab: "matching",
    },
    counts.unmatched > 0 && {
      label: `${countOf(counts.unmatched, ITEMS)} bez spárované nabídky`,
      tab: "comparison",
    },
    counts.missingPrices > 0 && {
      label: `${counts.missingPrices} ${plural(counts.missingPrices, { one: "chybějící cena", few: "chybějící ceny", other: "chybějících cen" })}`,
      tab: "comparison",
    },
    counts.incompatibleUnits > 0 && {
      label: `${counts.incompatibleUnits} ${plural(counts.incompatibleUnits, { one: "nesrovnatelná jednotka", few: "nesrovnatelné jednotky", other: "nesrovnatelných jednotek" })}`,
      tab: "comparison",
    },
  ].filter((item) => item !== false);

  return (
    <div className="grid mx-auto max-w-[1600px] items-start gap-6 px-4 pt-3 pb-6 md:px-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <p className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">{workspace.project.description}</p>
        <section aria-labelledby="supplier-summary" className="overflow-hidden card">
          <div className="border-b px-5 py-3.5">
            <h2 id="supplier-summary" className="text-[15px] font-semibold">Nákup od jednoho dodavatele</h2>
            <p className="mt-0.5 text-table text-muted-foreground">
              Součet zahrnuje jen položky, které lze spočítat. Neúplná nabídka se neoznačuje jako konečná cena.
            </p>
          </div>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Souhrn podle dodavatelů">
            <table className="w-full min-w-[640px] text-table">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className="px-4 py-2 text-start font-normal">Dodavatel</th>
                  <th scope="col" className="px-3 py-2 text-end font-normal">Srovnatelné</th>
                  <th scope="col" className="px-3 py-2 text-end font-normal">Nejnižší cena</th>
                  <th scope="col" className="px-3 py-2 text-end font-normal">Známý součet</th>
                  <th scope="col" className="px-4 py-2 text-start font-normal">Doprava a platnost</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {suppliers.map((summary) => (
                  <tr key={summary.supplier.id}>
                    <th scope="row" className="px-4 py-2.5 text-start font-medium">{summary.supplier.name}</th>
                    <td className="tabular px-3 py-2.5 text-end">{summary.comparableCount} z {rows.length}</td>
                    <td className="tabular px-3 py-2.5 text-end">{countOf(summary.bestCount, ITEMS)}</td>
                    <td className="tabular px-3 py-2.5 text-end whitespace-nowrap">
                      {summary.comparableCount === 0 ? (
                        <span className="text-muted-foreground">Nelze spočítat</span>
                      ) : summary.isComplete ? (
                        formatWholeCzk(summary.knownTotal)
                      ) : (
                        <>
                          <span className="text-muted-foreground">alespoň </span>
                          {formatWholeCzk(summary.knownTotal)}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-2.5"><TermsCell summary={summary} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <div className="space-y-6">
        <section aria-labelledby="best-mix" className="card p-4">
          <h2 id="best-mix" className="text-[15px] font-semibold">Nejnižší ceny po položkách</h2>
          <BestMix comparison={comparison} />
        </section>
        <section aria-labelledby="todo" className="overflow-hidden card">
          <h2 id="todo" className="border-b px-5 py-3.5 text-[15px] font-semibold">K vyřešení</h2>
          {todo.length === 0 ? (
            <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <CircleCheck className="size-4 text-success" aria-hidden="true" />
              Všechny položky jsou ověřené.
            </p>
          ) : (
            <ul className="p-2">
              {todo.map((item) => (
                <li key={item.label}>
                  <button
                    type="button"
                    onClick={() => onOpenTab(item.tab)}
                    className="flex min-h-8 w-full items-center justify-between gap-3 rounded-md px-2 py-1 text-start text-table text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                  >
                    <span className="tabular">{item.label}</span>
                    <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** Shared with the demo review queue so coverage and shipping caveats stay together. */
export function BestMix({ comparison }: { comparison: Comparison }) {
  const { rows, suppliers } = comparison;
  const bestTotal = rows.reduce((sum, row) => sum + (row.best?.lineTotal ?? 0), 0);
  const withBest = rows.filter((row) => row.best).length;
  const missingBest = rows.length - withBest;
  const shippingUnknown = suppliers.filter(
    (summary) => summary.bestCount > 0 && summary.shipping?.status === "unknown",
  ).length;
  const isExact = missingBest === 0 && shippingUnknown === 0;

  if (!withBest) return <p className="mt-2 text-sm text-muted-foreground">Zatím bez ověřených cen.</p>;
  return (
    <>
          <p className="tabular mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-2xl leading-tight font-semibold tracking-[-0.02em]">
            <span>{!isExact && <span className="text-base font-normal text-muted-foreground">alespoň </span>}{formatWholeCzk(bestTotal)}</span>
            {!isExact && <BasisTag basis="lower_bound" className="text-xs font-medium tracking-normal" />}
          </p>
          <p className="mt-1.5 text-table leading-normal text-pretty text-muted-foreground">
            Bez DPH a bez dopravy, pro {withBest} z {rows.length} položek s ověřenou cenou.
            {shippingUnknown > 0 && ` U ${shippingUnknown} z vybraných dodavatelů není známa doprava.`}
            {missingBest > 0 && ` ${countOf(missingBest, ITEMS)} zatím nejde vyčíslit.`}
          </p>
    </>
  );
}
