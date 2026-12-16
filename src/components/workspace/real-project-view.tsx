"use client";

import { CircleCheck, CircleDashed, FolderSearch, Info, MessagesSquare, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AddOffersDialog } from "@/components/app/add-offers-dialog";
import { formatFileSize } from "@/components/app/offer-file-fields";
import { StateMessage } from "@/components/state-message";
import { DocumentStatusLabel, Status } from "@/components/status";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { ACTIVE_STATUSES, useApi, type ProjectDetail } from "@/lib/uploads";
import { FormatIcon } from "./evidence-panel";
import { ProductMatching } from "./product-matching";
import { SectionNav } from "@/components/section-nav";
import { ProcurementSection } from "@/components/procurement/procurement-section";

/**
 * A purchasing project with real uploads. Shows processing status and the
 * extracted offers, product matching and procurement requests, whose
 * comparisons use only reviewed lines and confirmed product matches.
 */
export function RealProjectView({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<ProjectDetail>(`/api/projects/${id}`, (d) =>
    d.documents.some((doc) => ACTIVE_STATUSES.includes(doc.status)),
  );
  const [addOpen, setAddOpen] = useState(false);

  if (loading) return <div className="p-4 md:p-6" role="status">Načítám projekt…</div>;
  if (!data)
    return (
      <StateMessage
        icon={FolderSearch}
        title={error?.status === 404 ? "Projekt jsme nenašli" : "Projekt se nepodařilo načíst"}
        description={error?.message ?? ""}
        className="min-h-[60dvh] justify-center"
      >
        <Button asChild>
          <Link href="/projects">Zobrazit projekty</Link>
        </Button>
      </StateMessage>
    );

  const { project, documents, offers } = data;
  const requested = project.requestedItems.split("\n").map((line) => line.trim()).filter(Boolean);

  return (
    <div className="max-w-5xl space-y-6 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl leading-tight font-medium tracking-[-0.01em] wrap-anywhere">{project.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-table text-muted-foreground">
            <span>Vlastní data</span>
            <span>{project.baseCurrency}</span>
            <span className="tabular">Založeno {formatDate(project.createdAt)}</span>
            {project.deliveryDeadline && <span className="tabular">Termín dodání {formatDate(project.deliveryDeadline)}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="lg" variant="outline" className="px-3"><Link href={`/copilot?project=${project.id}`}><MessagesSquare aria-hidden="true" />Zeptat se Copilota</Link></Button>
          <Button size="lg" className="px-3" onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" />
            Přidat nabídky
          </Button>
        </div>
      </header>
      <SectionNav label="Části projektu" links={[
        ["requests-heading", "Nákupní požadavky"], ["matching-heading", "Párování"],
        ["offers-heading", "Nabídky"], ["documents-heading", "Dokumenty"],
      ]} />

      <p className="flex gap-2 rounded-lg bg-muted p-3 text-sm leading-normal text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        Položky jsou extrahované z vašich souborů. Párování používá hodnoty po vaší kontrole, ruční opravy mají přednost. Porovnání dodavatelů počítá jen se schválenými řádky a potvrzenými shodami produktů.
      </p>

      <ProductMatching projectId={id} />

      <ProcurementSection projectId={id} />

      <section aria-labelledby="offers-heading" className="overflow-hidden rounded-xl border bg-card">
        <h2 id="offers-heading" className="border-b px-4 py-3 text-sm font-medium">Extrahované nabídky</h2>
        {offers.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            {documents.length ? "Zatím žádná dokončená extrakce." : "Zatím žádné soubory. Přidejte první nabídku."}
          </p>
        ) : (
          <ul className="divide-y">
            {offers.map((offer) => (
              <li key={offer.id} className="grid gap-x-4 gap-y-1 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                <div className="min-w-0">
                  <Link href={`/documents/${offer.documentId}`} className="text-sm font-medium hover:underline">
                    {offer.supplierName}
                  </Link>
                  <p className="tabular mt-0.5 text-xs text-muted-foreground">
                    {offer.itemCount} položek · {offer.reviewCount} ke kontrole · {offer.currency ?? "měna neuvedena"}
                    {offer.validUntil && ` · platnost do ${formatDate(offer.validUntil)}`}
                    {offer.deliveryTerms && ` · ${offer.deliveryTerms}`}
                  </p>
                </div>
                {/* reviewStatus here is the human review state (server/records.ts getProject), not the extraction flag. */}
                {offer.reviewStatus === "ok" && offer.reviewCount === 0
                  ? <Status icon={CircleCheck} tone="success">Schváleno</Status>
                  : <Status icon={CircleDashed} tone="warning">Čeká na kontrolu</Status>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="documents-heading" className="overflow-hidden rounded-xl border bg-card">
        <h2 id="documents-heading" className="border-b px-4 py-3 text-sm font-medium">Dokumenty</h2>
        {documents.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Zatím žádné soubory.</p>
        ) : (
          <ul className="divide-y" aria-live="polite">
            {documents.map((doc) => (
              <li key={doc.id} className="grid gap-x-4 gap-y-1 p-4 md:grid-cols-[minmax(0,1fr)_8.5rem] md:items-start">
                <div className="flex min-w-0 gap-2.5">
                  <FormatIcon format={doc.format} className="mt-0.5" />
                  <div className="min-w-0">
                    <Link href={`/documents/${doc.id}`} className="text-sm font-medium wrap-anywhere hover:underline">
                      {doc.filename}
                    </Link>
                    <p className="tabular mt-0.5 text-xs text-muted-foreground">
                      {doc.supplierName} · {doc.format.toUpperCase()} · {formatFileSize(doc.sizeBytes)}
                      {doc.currentRunId && ` · ${doc.itemCount} položek`}
                    </p>
                    {doc.errorMessage && (
                      <p className={`mt-1.5 max-w-[70ch] text-table leading-normal ${doc.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
                        {doc.errorMessage}
                      </p>
                    )}
                  </div>
                </div>
                <div className="max-md:ps-6.5 md:text-end">
                  <DocumentStatusLabel status={doc.status} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {project.description && (
        <section className="rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">Popis projektu</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm wrap-anywhere">{project.description}</p>
        </section>
      )}

      {requested.length > 0 && (
        <section aria-labelledby="requested-heading" className="overflow-hidden rounded-xl border bg-card">
          <h2 id="requested-heading" className="border-b px-4 py-3 text-sm font-medium">Požadované produkty</h2>
          <ul className="divide-y text-sm">
            {requested.map((item, index) => (
              <li key={`${item}-${index}`} className="px-4 py-2.5 wrap-anywhere">{item}</li>
            ))}
          </ul>
        </section>
      )}

      <AddOffersDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        projectId={id}
        supplierOptions={[...new Set(documents.map((doc) => doc.supplierName))]}
        onUploaded={reload}
      />
    </div>
  );
}
