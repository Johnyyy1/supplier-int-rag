"use client";

import { Check, ChevronRight, Download, MessagesSquare, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { DocumentStatusLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/section-header";
import { SectionNav } from "@/components/section-nav";
import { formatFileSize } from "@/components/app/offer-file-fields";
import { formatDate, formatLocator } from "@/lib/format";
import { ACTIVE_STATUSES, api, useApi, type DocumentDetail, type FieldEvidence } from "@/lib/uploads";
import { FIELD_LABEL, IssueList, LineItemCard, ReviewStateLabel } from "./extraction-ui";
import { BackLink, Header, pageClass } from "./record-ui";
import { CommercialReview } from "./commercial-review";
import { ReviewQueue } from "./review-queue";

const dateTime = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Prague" });
const formatDateTime = (value: string | null) => (value ? dateTime.format(new Date(value)) : "—");

const STEPS: { key: keyof DocumentDetail["version"]; label: string }[] = [
  { key: "uploadedAt", label: "Nahráno" },
  { key: "queuedAt", label: "Zařazeno do fronty" },
  { key: "parsingStartedAt", label: "Čtení souboru" },
  { key: "extractingStartedAt", label: "Extrakce dat" },
  { key: "finishedAt", label: "Dokončeno" },
];

function OfferField({ field, value, evidence }: { field: string; value: string | null; evidence?: FieldEvidence }) {
  return (
    <div className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:px-5">
      <dt className="text-table text-muted-foreground">{FIELD_LABEL[field]}</dt>
      <dd className="text-sm wrap-anywhere">
        {value ?? <span className="text-muted-foreground">Neuvedeno v dokumentu</span>}
        {evidence?.locator && (
          <span className="block text-xs text-muted-foreground">
            {formatLocator(evidence.locator)}
            {evidence.kind !== "extracted" && ` · ${evidence.note ?? "odvozeno"}`}
          </span>
        )}
        {evidence && !evidence.locator && evidence.note && <span className="block text-xs text-muted-foreground">{evidence.note}</span>}
      </dd>
    </div>
  );
}

/** Detail of a real upload: status, errors, extracted offer and line items with their sources. */
export function RealDocumentView({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<DocumentDetail>(`/api/documents/${id}`, (d) =>
    ACTIVE_STATUSES.includes(d.version.status),
  );
  const [onlyReview, setOnlyReview] = useState(false);
  const [busy, setBusy] = useState(false);

  if (loading)
    return (
      <div className={pageClass} role="status" aria-label="Načítám dokument…">
        <div className="skeleton h-14 w-80 max-w-full rounded-xl" />
        <div className="skeleton h-36 rounded-2xl" />
        <div className="skeleton h-64 rounded-2xl" />
      </div>
    );
  if (!data)
    return (
      <div className={pageClass}>
        <Header
          title={error?.status === 404 ? "Dokument jsme nenašli" : "Dokument se nepodařilo načíst"}
          description={error?.message ?? ""}
        />
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href="/documents">Zpět na dokumenty</Link>
          </Button>
          {error?.status !== 404 && <Button onClick={reload}>Zkusit znovu</Button>}
        </div>
      </div>
    );

  const { document: doc, version, offer, items, runs, activeJob } = data;
  const active = ACTIVE_STATUSES.includes(version.status);
  const currentRun = runs.find((run) => run.id === version.currentRunId);
  // Review state, not the extraction flag: an item with machine findings that a person approved is done.
  const recordOf = (sourceRowId: string) => data.reviewed.find((r) => r.target === sourceRowId);
  const open = (item: (typeof items)[number]) => !recordOf(item.sourceRowId)?.approved;
  const shown = onlyReview ? items.filter(open) : items;
  const reviewCount = items.filter(open).length;
  const openRecords = data.reviewed.filter((record) => !record.approved).length;

  async function reprocess() {
    setBusy(true);
    try {
      await api.reprocess(id);
      toast("Dokument zařazen ke zpracování", { description: "Předchozí výsledky zůstávají v historii." });
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={pageClass}>
      <header className="space-y-2">
        <BackLink href="/documents">Dokumenty</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] wrap-anywhere">{doc.filename}</h1>
              <DocumentStatusLabel status={version.status} />
            </div>
            <p className="tabular mt-1 text-table text-muted-foreground wrap-anywhere">
              {doc.supplierName} · <Link href={`/projects/${doc.projectId}`} className="rounded-sm text-foreground underline-offset-4 hover:underline">{doc.projectName}</Link> · {doc.format.toUpperCase()} · {formatFileSize(doc.sizeBytes)} · verze {doc.version}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href={`/copilot?document=${id}`}><MessagesSquare aria-hidden="true" />Zeptat se Copilota</Link>
            </Button>
            <Button variant="outline" asChild>
              <a href={`/api/documents/${id}/file`} download>
                <Download aria-hidden="true" />
                Stáhnout originál
              </a>
            </Button>
            {!active && (
              <Button variant="outline" onClick={reprocess} disabled={busy}>
                <RotateCcw aria-hidden="true" />
                Zpracovat znovu
              </Button>
            )}
          </div>
        </div>
      </header>

      <SectionNav label="Části dokumentu" links={[
        ["status-heading", "Stav"], ["terms-heading", "Obchodní podmínky"],
        ...(data.reviewed.length ? [["review-heading", "Kontrola"] as [string, string]] : []),
        ...(offer ? [["offer-heading", "Údaje nabídky"], ["items-heading", "Položky"]] as [string, string][] : []),
      ]} />

      <section aria-labelledby="status-heading" className="card scroll-mt-20 overflow-hidden" aria-live="polite">
        <SectionHeader as="h2" id="status-heading" title="Stav zpracování" />
        <div className="border-t px-4 py-3.5 sm:px-5">
        {active && (
          <p className="text-sm">
            Zpracování běží na serveru. Stránku můžete zavřít, výsledek se uloží.
            {activeJob?.lastError && <span className="mt-1 block text-table text-warning">{version.errorMessage}</span>}
          </p>
        )}
        {version.status === "failed" && (
          <p className="text-sm text-destructive">
            {version.errorMessage ?? "Zpracování selhalo."}
            {currentRun && " Zobrazují se výsledky předchozího úspěšného zpracování."}
          </p>
        )}
        {version.status === "needs_review" && (
          <p className="text-sm">
            Extrakce doběhla. {openRecords} z {data.reviewed.length} záznamů čeká na lidskou kontrolu.
            Hodnoty jsou návrh ověřený pravidly; nejisté údaje nejsou doplněny.
          </p>
        )}
        {version.status === "completed" && (
          <p className="text-sm">Všechny záznamy jsou zkontrolované a schválené.</p>
        )}
        <ol className="mt-3.5 grid gap-x-4 gap-y-2.5 text-table text-muted-foreground sm:grid-cols-5">
          {STEPS.map((step) => {
            // A finished run passed every step even when older runs did not record each timestamp.
            const done = !!version[step.key] || version.status === "completed" || version.status === "needs_review";
            return (
              <li key={step.key} className="flex gap-2.5 sm:flex-col sm:gap-2">
                <span aria-hidden="true" className="flex items-center gap-2 sm:w-full">
                  <span className={done ? "flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground" : "size-4 shrink-0 rounded-full border-2 border-border-strong"}>
                    {done && <Check className="size-2.5" strokeWidth={3} />}
                  </span>
                  <span className={`hidden h-px flex-1 sm:block ${done ? "bg-primary/40" : "bg-border"}`} />
                </span>
                <span className={done ? "text-foreground" : undefined}>
                  {step.label}
                  <span className="tabular block text-xs text-muted-foreground">{formatDateTime(version[step.key] as string | null)}</span>
                </span>
              </li>
            );
          })}
        </ol>
        {currentRun && currentRun.warnings.length > 0 && (
          <ul className="mt-3 space-y-1 text-table text-muted-foreground">
            {currentRun.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        </div>
      </section>

      <CommercialReview data={data} active={active} reload={reload} />
      <ReviewQueue id={id} data={data} reload={reload} />

      {offer && (
        <section aria-labelledby="offer-heading" className="card scroll-mt-20 overflow-hidden">
          <SectionHeader as="h2" id="offer-heading" title="Údaje nabídky">
            <ReviewStateLabel record={data.reviewed.find((r) => r.target === "offer")} />
          </SectionHeader>
          <dl className="divide-y border-t">
            <OfferField field="supplier_name" value={offer.supplierNameText} evidence={offer.evidence.supplier_name} />
            <OfferField field="offer_date" value={offer.offerDate && formatDate(offer.offerDate)} evidence={offer.evidence.offer_date} />
            <OfferField field="valid_until" value={offer.validUntil && formatDate(offer.validUntil)} evidence={offer.evidence.valid_until} />
            <OfferField field="currency" value={offer.currency} evidence={offer.evidence.currency} />
            <OfferField
              field="prices_vat"
              value={offer.pricesIncludeVat === "excl" ? "Ceny bez DPH" : offer.pricesIncludeVat === "incl" ? "Ceny včetně DPH" : null}
              evidence={offer.evidence.prices_vat}
            />
            <OfferField field="payment_terms" value={offer.paymentTerms} evidence={offer.evidence.payment_terms} />
            <OfferField field="delivery_terms" value={offer.deliveryTerms} evidence={offer.evidence.delivery_terms} />
          </dl>
          {offer.issues.length > 0 && <div className="border-t px-4 pb-4 sm:px-5"><IssueList issues={offer.issues} /></div>}
        </section>
      )}

      {offer && (
        <section aria-labelledby="items-heading" className="scroll-mt-20">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 id="items-heading" className="text-[15px] font-semibold tracking-[-0.01em]">
              Extrahované položky <span className="tabular ml-1 font-normal text-muted-foreground">{items.length}</span>
            </h2>
            {reviewCount > 0 && (
              <Button size="sm" variant="ghost" aria-pressed={onlyReview} onClick={() => setOnlyReview((value) => !value)}>
                {onlyReview ? "Zobrazit všechny" : `Jen ke kontrole (${reviewCount})`}
              </Button>
            )}
          </div>
          {!items.length && <p className="text-sm text-muted-foreground">V dokumentu nebyly nalezeny žádné položky.</p>}
          <div className="space-y-3">
            {shown.map((item) => (
              <LineItemCard key={item.id} item={item} record={recordOf(item.sourceRowId)} offerCurrency={offer?.currency} />
            ))}
          </div>
        </section>
      )}

      {runs.length > 0 && (
        <details className="card group overflow-hidden">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3.5 text-sm font-semibold sm:px-5 [&::-webkit-details-marker]:hidden">
            Historie zpracování <span className="tabular font-normal text-muted-foreground">({runs.length})</span>
            <ChevronRight className="ms-auto size-4 text-muted-foreground transition-transform duration-(--dur-hover) group-open:rotate-90" aria-hidden="true" />
          </summary>
          <ul className="divide-y border-t text-table">
            {runs.map((run) => (
              <li key={run.id} className="px-4 py-3 sm:px-5">
                <span className="font-medium">{formatDateTime(run.finishedAt)}</span>
                {run.id === version.currentRunId && <span className="ml-2 text-muted-foreground">zobrazený výsledek</span>}
                <span className="block text-muted-foreground">
                  {run.status === "failed" ? `Selhalo: ${run.errorMessage}` : run.status === "completed" ? "Bez nálezů" : "Ke kontrole"}
                </span>
                <span className="block text-xs text-muted-foreground">
                  Parser {run.parser} {run.parserVersion}
                  {run.model && ` · model ${run.provider}/${run.model} · prompt ${run.promptVersion} · schéma ${run.schemaVersion}`}
                  {run.diagnostics.itemsMethod === "table" && " · položky přečteny z tabulky bez modelu"}
                  {run.diagnostics.llmMs !== undefined && ` · model ${Math.round(run.diagnostics.llmMs / 1000)} s`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
