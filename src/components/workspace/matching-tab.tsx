"use client";

import { ArrowLeftRight, CircleCheck, FileSearch, ListChecks } from "lucide-react";
import { useMemo, useState } from "react";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import type { Comparison, EvaluatedOffer, ComparisonRow } from "@/lib/domain/comparison";
import type { ReviewOutcome } from "@/lib/domain/types";
import { formatLocator, formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { canReview, MATCH_METHOD, ReviewActions } from "./evidence-panel";
import { OfferStateLabel } from "./offer-state";

type View = "open" | "alternatives" | "decided" | "automatic";

const isOpen = (offer: EvaluatedOffer) => offer.line.match.status === "probable_match" && !offer.review;
const isAlternative = (offer: EvaluatedOffer) => offer.line.match.status === "possible_alternative" && !offer.review;
const isDecided = (offer: EvaluatedOffer) => canReview(offer) && Boolean(offer.review);

function MatchCard({
  row,
  offer,
  onDecide,
  onOpenEvidence,
}: {
  row: ComparisonRow;
  offer: EvaluatedOffer;
  onDecide: (lineId: string, outcome: ReviewOutcome) => void;
  onOpenEvidence: (requirementId: string, lineId: string) => void;
}) {
  const { line } = offer;
  const locator = line.evidence.find((item) => item.fieldName === "Popis")?.sourceLocator;
  return (
    <li className="rounded-xl border bg-card">
      <div className="grid md:grid-cols-[minmax(0,1fr)_32px_minmax(0,1fr)]">
        <div className="p-4">
          <p className="text-xs text-muted-foreground">Požadovaný produkt</p>
          <p className="mt-1 text-sm font-medium">{row.product.canonicalName}</p>
          <p className="mt-0.5 text-table text-muted-foreground">{row.product.manufacturer}</p>
          <p className="mt-1.5 font-mono text-xs wrap-anywhere">{row.product.manufacturerPartNumber}</p>
          <p className="font-mono text-xs text-muted-foreground">{row.product.ean ? `EAN ${row.product.ean}` : "Bez EAN"}</p>
        </div>
        <div className="hidden items-center justify-center md:flex">
          <ArrowLeftRight className="size-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        </div>
        <div className="border-t p-4 md:border-t-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="text-xs text-muted-foreground">Nabídka: {offer.supplier.shortName}</p>
            <OfferStateLabel state={offer.state} />
          </div>
          <p className="mt-1 font-mono text-table wrap-anywhere">{line.originalDescription}</p>
          <p className="mt-1.5 font-mono text-xs wrap-anywhere">{line.originalSku ? `Kód ${line.originalSku}` : "Kód neuveden"}</p>
          <p className="tabular text-xs text-muted-foreground">
            {offer.unitPrice === null ? "Cena neuvedena" : `${formatPrice(offer.unitPrice)} Kč/${offer.unit}`}
            {locator ? ` · ${formatLocator(locator)}` : ""}
          </p>
        </div>
      </div>
      <div className="border-t p-4">
        <p className="text-sm leading-relaxed">{line.match.explanation}</p>
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-table sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-muted-foreground">Metoda</dt>
          <dd>{MATCH_METHOD[line.match.matchMethod]}</dd>
          {line.match.agreements.length > 0 && (
            <>
              <dt className="text-muted-foreground">Shoduje se</dt>
              <dd>{line.match.agreements.join(", ")}</dd>
            </>
          )}
          {line.match.differences.length > 0 && (
            <>
              <dt className="text-muted-foreground">Rozdíly</dt>
              <dd className="text-warning">{line.match.differences.join(", ")}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-background/60 p-3 md:px-4">
        {canReview(offer) ? (
          <ReviewActions offer={offer} onDecide={onDecide} />
        ) : (
          <p className="text-table text-muted-foreground">Schváleno automaticky podle přesné shody identifikátoru.</p>
        )}
        <Button variant="ghost" size="lg" className="px-2.5" onClick={() => onOpenEvidence(row.requirement.id, line.id)}>
          <FileSearch aria-hidden="true" />
          Zobrazit důkazy
        </Button>
      </div>
    </li>
  );
}

export function MatchingTab({
  comparison,
  onDecide,
  onOpenEvidence,
}: {
  comparison: Comparison;
  onDecide: (lineId: string, outcome: ReviewOutcome) => void;
  onOpenEvidence: (requirementId: string, lineId: string) => void;
}) {
  const [view, setView] = useState<View>("open");

  const pairs = useMemo(
    () => comparison.rows.flatMap((row) => row.offers.map((offer) => ({ row, offer }))),
    [comparison],
  );
  const groups: Record<View, typeof pairs> = {
    open: pairs.filter(({ offer }) => isOpen(offer)),
    alternatives: pairs.filter(({ offer }) => isAlternative(offer)),
    decided: pairs.filter(({ offer }) => isDecided(offer)),
    automatic: pairs.filter(({ offer }) => offer.line.match.status === "exact_match"),
  };
  const views: { value: View; label: string }[] = [
    { value: "open", label: "Ke kontrole" },
    { value: "alternatives", label: "Alternativy" },
    { value: "decided", label: "Rozhodnuté" },
    { value: "automatic", label: "Automaticky schválené" },
  ];
  const visible = groups[view];

  return (
    <div className="max-w-5xl space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">Párování produktů</h2>
          <p className="mt-0.5 text-table text-muted-foreground">
            Podobný název není důkaz totožnosti. Do nejnižší ceny vstupují jen shody ověřené identifikátorem nebo vámi.
          </p>
        </div>
        <div role="group" aria-label="Zobrazit shody" className="flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5">
          {views.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={view === item.value}
              onClick={() => setView(item.value)}
              className={cn(
                "tabular min-h-8 rounded-md px-2.5 text-table text-muted-foreground transition-colors duration-150 hover:text-foreground pointer-coarse:min-h-10",
                view === item.value && "bg-card font-medium text-foreground shadow-raised",
              )}
            >
              {item.label} ({groups[item.value].length})
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-xl border bg-card">
          {view === "open" ? (
            <StateMessage
              icon={CircleCheck}
              title="Všechny shody jsou zkontrolované"
              description="Nic teď nečeká na vaše rozhodnutí. Výsledek najdete v porovnání."
            />
          ) : (
            <StateMessage
              icon={ListChecks}
              title={view === "decided" ? "Zatím žádná rozhodnutí" : view === "alternatives" ? "Žádné možné alternativy" : "Žádné automaticky schválené shody"}
              description={
                view === "decided"
                  ? "Potvrzené a zamítnuté shody se zobrazí tady a můžete je vrátit."
                  : view === "alternatives"
                    ? "Technicky podobné produkty, které nejsou totožné, se zobrazí tady."
                    : "Automaticky se schvalují jen shody s přesným EAN nebo označením výrobce."
              }
            />
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map(({ row, offer }) => (
            <MatchCard key={offer.line.id} row={row} offer={offer} onDecide={onDecide} onOpenEvidence={onOpenEvidence} />
          ))}
        </ul>
      )}
    </div>
  );
}
