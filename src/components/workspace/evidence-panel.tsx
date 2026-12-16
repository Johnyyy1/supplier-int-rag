"use client";
import Link from "next/link";

import { Calculator, CircleCheck, FileSpreadsheet, FileText, GitCompareArrows, HelpCircle, TriangleAlert, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { demoActions } from "@/lib/demo/store";
import type { Comparison, EvaluatedOffer } from "@/lib/domain/comparison";
import type { DocumentFormat, Evidence, MatchMethod, ProjectWorkspace, ReviewOutcome } from "@/lib/domain/types";
import { formatCzk, formatDate, formatLocator, formatPrice, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";
import { OfferStateLabel } from "./offer-state";
import type { EvidenceSelection } from "./project-workspace";

export const MATCH_METHOD: Record<MatchMethod, string> = {
  ean: "Přesná shoda EAN",
  manufacturer_mpn: "Výrobce a označení výrobce",
  attributes: "Technické parametry",
  fuzzy_text: "Podobnost textu",
};

export function FormatIcon({ format, className }: { format: DocumentFormat; className?: string }) {
  const Icon = format === "pdf" ? FileText : FileSpreadsheet;
  return <Icon className={cn("size-4 shrink-0 text-muted-foreground", className)} strokeWidth={1.75} aria-hidden="true" />;
}

export function canReview(offer: EvaluatedOffer) {
  return offer.line.match.status === "probable_match" || offer.line.match.status === "possible_alternative";
}

export function ReviewActions({
  offer,
  onDecide,
  size = "lg",
}: {
  offer: EvaluatedOffer;
  onDecide: (lineId: string, outcome: ReviewOutcome) => void;
  size?: "lg" | "default";
}) {
  const id = offer.line.id;
  const fixtureReview = offer.line.match.review;
  if (offer.review) {
    const label =
      offer.review.outcome === "confirmed" ? "Potvrdil(a)" : offer.review.outcome === "rejected" ? "Zamítl(a)" : "Alternativu označil(a)";
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-table text-muted-foreground">
          {label} {offer.review.reviewedBy}, <span className="tabular">{formatDate(offer.review.reviewedAt)}</span>
        </p>
        {offer.review !== fixtureReview && (
          <Button variant="ghost" size="sm" onClick={() => demoActions.undoDecision(id)}>
            <Undo2 aria-hidden="true" />
            Vrátit rozhodnutí
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button size={size} className="px-3" onClick={() => onDecide(id, "confirmed")}>
        <CircleCheck aria-hidden="true" />
        Potvrdit shodu
      </Button>
      <Button variant="outline" size={size} className="px-3" onClick={() => onDecide(id, "rejected")}>
        Zamítnout
      </Button>
      {offer.line.match.status !== "possible_alternative" && (
        <Button variant="ghost" size={size} className="px-3" onClick={() => onDecide(id, "alternative")}>
          Je to alternativa
        </Button>
      )}
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon?: typeof HelpCircle; children: React.ReactNode }) {
  return (
    <section className="border-t px-4 py-3.5">
      <h3 className="mb-2 flex items-center gap-1.5 text-table font-medium">
        {Icon && <Icon className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />}
        {title}
      </h3>
      {children}
    </section>
  );
}

function EvidenceTable({ evidence }: { evidence: Evidence[] }) {
  return (
    <dl className="space-y-2.5">
      {evidence.map((item) => (
        <div key={item.fieldName}>
          <dt className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
            <span>{item.fieldName}</span>
            <span className="tabular text-end">{formatLocator(item.sourceLocator)}</span>
          </dt>
          <dd className="mt-0.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-2 text-table">
            <span className="font-mono text-xs leading-normal wrap-anywhere">{item.originalValue}</span>
            <span aria-hidden="true" className="text-muted-foreground">→</span>
            <span className="tabular wrap-anywhere">
              <span className="sr-only">normalizováno na </span>
              {item.extractedValue}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function OfferDetail({
  offer,
  workspace,
  onDecide,
}: {
  offer: EvaluatedOffer;
  workspace: ProjectWorkspace;
  onDecide: (lineId: string, outcome: ReviewOutcome) => void;
}) {
  const document = workspace.documents.find((candidate) => candidate.id === offer.offer.sourceDocumentId);
  const { match } = offer.line;
  const { shipping } = offer.offer;
  return (
    <>
      <Section title="Zdroj">
        <div className="rounded-lg border bg-background p-3">
          <p className="font-mono text-xs leading-relaxed wrap-anywhere">{offer.line.originalDescription}</p>
          {offer.line.originalSku && (
            <p className="mt-1 font-mono text-xs text-muted-foreground wrap-anywhere">Kód: {offer.line.originalSku}</p>
          )}
        </div>
        <dl className="mt-2.5 space-y-1 text-table">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Dodavatel</dt>
            <dd className="text-end"><Link href={`/suppliers/${offer.supplier.id}`} className="hover:underline">{offer.supplier.name}</Link></dd>
          </div>
          {document && (
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">Dokument</dt>
              <dd className="flex min-w-0 items-center gap-1.5 text-end">
                <FormatIcon format={document.format} className="size-3.5" />
                <Link href={`/documents/${document.id}`} className="wrap-anywhere hover:underline">{document.filename}</Link>
              </dd>
            </div>
          )}
          {document && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Verze dokumentu</dt>
              <dd className="tabular">{document.version}</dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Platnost nabídky</dt>
            <dd className={cn("tabular text-end", offer.state === "expired" && "font-medium text-warning")}>
              {formatDate(offer.offer.validFrom)} – {formatDate(offer.offer.validUntil)}
            </dd>
          </div>
        </dl>
      </Section>

      <Section title="Výpočet" icon={Calculator}>
        {offer.calculation ? (
          <p className="tabular text-sm">{offer.calculation}</p>
        ) : (
          <p className="text-sm text-muted-foreground">Cenu nelze vypočítat. Nic se nedopočítává ani neodhaduje.</p>
        )}
        {offer.orderQuantity !== null && offer.lineTotal !== null && (
          <p className="tabular mt-1 text-table text-muted-foreground">
            Objednané množství {formatQuantity(offer.orderQuantity, offer.unit)}, cena {formatCzk(offer.lineTotal)} bez dopravy
            {offer.moqRaisesQuantity && (
              <span className="mt-1 flex items-start gap-1.5 font-medium text-warning">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                Minimální odběr je {formatQuantity(offer.line.minimumOrderQuantity as number, offer.unit)}, nad požadované množství. Nižší jednotková cena nemusí být levnější celkově.
              </span>
            )}
          </p>
        )}
      </Section>

      <Section title="Původní a normalizované hodnoty">
        <EvidenceTable evidence={offer.line.evidence} />
        <div className="mt-2.5 border-t pt-2.5">
          {shipping.status === "known" ? (
            <EvidenceTable evidence={[shipping.evidence]} />
          ) : (
            <p className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
              <span>Doprava</span>
              <span className="font-medium text-warning">V nabídce neuvedeno</span>
            </p>
          )}
        </div>
      </Section>

      <Section title="Vysvětlení shody" icon={GitCompareArrows}>
        <p className="text-table text-muted-foreground">Metoda: {MATCH_METHOD[match.matchMethod]}</p>
        <p className="mt-1 text-sm leading-relaxed">{match.explanation}</p>
        {match.agreements.length > 0 && (
          <ul aria-label="Shodné údaje" className="mt-2 space-y-0.5 text-table">
            {match.agreements.map((item) => (
              <li key={item} className="flex items-start gap-1.5">
                <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        )}
        {match.differences.length > 0 && (
          <ul aria-label="Rozdíly a nejasnosti" className="mt-1 space-y-0.5 text-table">
            {match.differences.map((item) => (
              <li key={item} className="flex items-start gap-1.5">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {offer.unknowns.length > 0 && (
        <Section title="Neznámé údaje" icon={HelpCircle}>
          <ul className="list-disc space-y-0.5 ps-4 text-table marker:text-muted-foreground">
            {offer.unknowns.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Section>
      )}

      {canReview(offer) && (
        <Section title="Vaše rozhodnutí">
          <ReviewActions offer={offer} onDecide={onDecide} />
        </Section>
      )}
    </>
  );
}

/**
 * Non-modal on desktop so the table stays usable beside it; on phones it fills
 * the screen and the shell underneath goes inert. CSS transitions keep it
 * interruptible when toggled mid-flight.
 */
export function EvidencePanel({
  workspace,
  comparison,
  selection,
  onSelectLine,
  onClose,
  onDecide,
}: {
  workspace: ProjectWorkspace;
  comparison: Comparison;
  selection: EvidenceSelection | null;
  onSelectLine: (lineId: string) => void;
  onClose: () => void;
  onDecide: (lineId: string, outcome: ReviewOutcome) => void;
}) {
  const open = selection !== null;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // Keep the last content on screen while the panel slides out.
  const [shown, setShown] = useState(selection);
  if (selection && selection !== shown) setShown(selection);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = globalThis.document.activeElement as HTMLElement | null;
    headingRef.current?.focus({ preventScroll: true });
    const trigger = returnFocusRef;
    return () => {
      if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      // Radix marks Escape as handled when an open menu or dialog consumed it.
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    }
    globalThis.document.addEventListener("keydown", onKeyDown);
    return () => globalThis.document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const shell = globalThis.document.getElementById("app-shell");
    const narrow = window.matchMedia("(max-width: 767px)");
    const apply = () => {
      if (shell) shell.inert = narrow.matches;
    };
    apply();
    narrow.addEventListener("change", apply);
    return () => {
      narrow.removeEventListener("change", apply);
      if (shell) shell.inert = false;
    };
  }, [open]);

  if (!shown) return null;

  const row = comparison.rows.find((candidate) => candidate.requirement.id === shown.requirementId);
  if (!row) return null;
  const active =
    row.offers.find((offer) => offer.line.id === shown.lineId) ?? row.best ?? row.offers[0] ?? null;

  return createPortal(
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-40 bg-black/20 transition-opacity duration-200 md:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        role="dialog"
        aria-modal={false}
        aria-labelledby="evidence-title"
        inert={!open}
        data-open={open}
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 flex h-[88dvh] w-full flex-col overscroll-contain rounded-t-[28px] bg-panel shadow-floating transition-[translate,visibility,opacity] md:inset-x-auto md:end-2.5 md:top-[calc(72px+var(--safe-t))] md:bottom-2.5 md:h-auto md:w-[440px] md:rounded-[22px]",
          "ease-drawer duration-240 data-[open=false]:duration-180",
          "max-md:starting:translate-y-full max-md:data-[open=false]:translate-y-full md:starting:translate-x-[calc(100%+16px)] data-[open=false]:invisible md:data-[open=false]:translate-x-[calc(100%+16px)]",
          "motion-reduce:starting:opacity-0 motion-reduce:data-[open=false]:opacity-0 max-md:motion-reduce:starting:translate-y-0 max-md:motion-reduce:data-[open=false]:translate-y-0 md:motion-reduce:starting:translate-x-0 md:motion-reduce:data-[open=false]:translate-x-0",
        )}
      >
        <div className="flex shrink-0 items-start gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">Důkazy k položce</p>
            <h2 id="evidence-title" ref={headingRef} tabIndex={-1} className="text-[17px] leading-snug font-semibold tracking-[-0.015em] outline-none">
              {row.product.canonicalName}
            </h2>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground wrap-anywhere">
              {row.product.manufacturerPartNumber}
              {row.product.ean ? ` · EAN ${row.product.ean}` : ""}
            </p>
            <p className="tabular mt-1 text-table text-muted-foreground">
              Požadováno {formatQuantity(row.requirement.requiredQuantity, row.requirement.requiredUnit)}
            </p>
          </div>
          <Button variant="ghost" size="icon" className="pointer-coarse:size-10" aria-label="Zavřít důkazy" onClick={onClose}>
            <X aria-hidden="true" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {row.offers.length === 0 ? (
            <p className="border-t px-4 py-6 text-sm text-muted-foreground">
              Žádný dodavatel tento produkt nenabízí. Nejde o nulovou cenu, jen o chybějící nabídku.
            </p>
          ) : (
            <>
              <section aria-label="Nabídky dodavatelů" className="border-t p-2">
                <ul className="space-y-0.5">
                  {row.offers.map((offer) => {
                    const isActive = active?.line.id === offer.line.id;
                    return (
                      <li key={offer.line.id}>
                        <button
                          type="button"
                          aria-current={isActive || undefined}
                          onClick={() => onSelectLine(offer.line.id)}
                          className="press flex min-h-10 w-full flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg px-2.5 py-1.5 text-start text-table hover:bg-hover aria-current:bg-selected"
                        >
                          <span className="font-medium">{offer.supplier.shortName}</span>
                          <span className="ms-auto flex flex-wrap items-center justify-end gap-x-2.5">
                            <OfferStateLabel state={offer.state} />
                            <span className={cn("num", row.best?.line.id === offer.line.id && "font-semibold")}>
                              {offer.unitPrice !== null && `${formatPrice(offer.unitPrice)} Kč/${offer.unit}`}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
              {active && <OfferDetail offer={active} workspace={workspace} onDecide={onDecide} />}
            </>
          )}
        </div>
      </aside>
    </>,
    globalThis.document.body,
  );
}
