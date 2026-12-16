"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentStatusLabel } from "@/components/status";
import { FormatIcon } from "@/components/workspace/evidence-panel";
import { formatDate, formatLocator, formatPrice } from "@/lib/format";
import { normalize, type Records } from "@/lib/records";
import { ACTIVE_STATUSES, useApi, type RealDocument } from "@/lib/uploads";
import { useRecords } from "./use-records";
import { UploadDialog } from "./upload-dialog";
import {
  Header,
  DemoNote,
  SearchField,
  Filter,
  Empty,
  RecordState,
  Row,
  RowMenu,
  pageClass,
} from "./record-ui";

type DocumentRow = Records["documents"][number] & { real?: boolean; supplierName?: string; projectName?: string };

/** Real uploads in the shape of demo document rows, so both share one table and filters. */
export function toDocumentRows(documents: RealDocument[]): DocumentRow[] {
  return documents.map((d) => ({
    id: d.id,
    projectId: d.projectId,
    supplierId: d.supplierId,
    filename: d.filename,
    format: d.format,
    version: d.version,
    processingStatus: d.status,
    processingNote: d.errorMessage,
    uploadedAt: d.createdAt,
    real: true,
    supplierName: d.supplierName,
    projectName: d.projectName,
  }));
}

export function DocumentsTable({
  documents,
  records,
  children,
}: {
  documents: DocumentRow[];
  records: Records;
  /** Optional card header, rendered inside the same surface as the table. */
  children?: ReactNode;
}) {
  return (
    <div className="overflow-hidden card">
      {children}
      <table className="w-full table-fixed text-left text-sm">
        <caption className="sr-only">Dokumenty dodavatelů</caption>
        <thead className={`border-b bg-hover/60 text-xs text-muted-foreground ${children ? "border-t" : ""}`}>
          <tr>
            <th className="py-3 ps-4 pe-4 font-medium sm:ps-5">Dokument</th>
            <th className="hidden w-[16%] p-3 font-medium md:table-cell">
              Dodavatel
            </th>
            <th className="hidden w-[19%] p-3 font-medium xl:table-cell">
              Projekt
            </th>
            <th className="hidden w-32 p-3 font-medium sm:table-cell">Stav</th>
            <th className="hidden w-28 p-3 font-medium lg:table-cell">Datum</th>
            <th className="w-14">
              <span className="sr-only">Akce</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {documents.map((d) => {
            const supplier = records.suppliers.find(
              (s) => s.id === d.supplierId,
            );
            return (
              <Row key={d.id} href={`/documents/${d.id}`}>
                <td className="py-3 ps-4 pe-4 sm:ps-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <FormatIcon format={d.format} />
                    <div className="min-w-0">
                      <Link
                        href={`/documents/${d.id}`}
                        className="block truncate font-medium hover:underline"
                      >
                        {d.filename}
                      </Link>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {d.format.toUpperCase()} ·{" "}
                        {d.real
                          ? `Nahraný soubor · verze ${d.version}`
                          : d.demoUpload
                            ? "Lokální metadata"
                            : `Ukázka · verze ${d.version}`}
                      </p>
                      <div className="mt-1 sm:hidden">
                        <DocumentStatusLabel status={d.processingStatus} />
                      </div>
                    </div>
                  </div>
                </td>
                <td className="hidden p-3 md:table-cell">
                  {d.real ? (
                    <span className="block truncate text-muted-foreground">{d.supplierName}</span>
                  ) : (
                    <Link
                      href={`/suppliers/${encodeURIComponent(d.supplierId)}`}
                      className="block truncate text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {supplier?.shortName ?? "Dodavatel neuveden"}
                    </Link>
                  )}
                </td>
                <td className="hidden p-3 xl:table-cell">
                  <Link
                    href={`/projects/${d.projectId}`}
                    className="block truncate text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {d.projectName ??
                      records.projects.find((p) => p.id === d.projectId)?.name ??
                      "Projekt"}
                  </Link>
                </td>
                <td className="hidden p-3 sm:table-cell">
                  <DocumentStatusLabel status={d.processingStatus} />
                </td>
                <td className="hidden p-3 text-xs text-muted-foreground tabular-nums lg:table-cell">
                  {formatDate(d.uploadedAt)}
                </td>
                <td>
                  <RowMenu href={`/documents/${d.id}`} label={d.filename} />
                </td>
              </Row>
            );
          })}
        </tbody>
      </table>
      {!documents.length && <Empty title="Žádné související dokumenty" />}
    </div>
  );
}
export function DocumentsView({ id }: { id?: string }) {
  const records = useRecords();
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [format, setFormat] = useState("all");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("date");
  const [upload, setUpload] = useState(false);
  const real = useApi<{ documents: RealDocument[] }>(id ? null : "/api/documents", (data) =>
    data.documents.some((d) => ACTIVE_STATUSES.includes(d.status)),
  );
  const allDocuments: DocumentRow[] = [...toDocumentRows(real.data?.documents ?? []), ...records.documents];
  const projectOptions = [
    ...new Map(allDocuments.filter((d) => d.real).map((d) => [d.projectId, d.projectName!])),
    ...records.projects.map((p) => [p.id, p.name] as const),
  ];
  const supplierOptions = [
    ...new Map(allDocuments.filter((d) => d.real).map((d) => [d.supplierId, d.supplierName!])),
    ...records.suppliers.map((s) => [s.id, s.name] as const),
  ];
  const filtered = allDocuments
    .filter(
      (d) =>
        normalize(d.filename).includes(normalize(query)) &&
        (project === "all" || d.projectId === project) &&
        (supplier === "all" || d.supplierId === supplier) &&
        (format === "all" || d.format === format) &&
        (status === "all" || d.processingStatus === status),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.filename.localeCompare(b.filename, "cs")
        : sort === "oldest"
          ? a.uploadedAt.localeCompare(b.uploadedAt)
          : b.uploadedAt.localeCompare(a.uploadedAt),
    );
  const active =
    !!query || [project, supplier, format, status].some((v) => v !== "all");
  const reset = () => {
    setQuery("");
    setProject("all");
    setSupplier("all");
    setFormat("all");
    setStatus("all");
  };
  const d = records.documents.find((d) => d.id === id);
  const workspace = records.workspaces.find(
    (w) => w.project.id === d?.projectId,
  );
  const offers = records.offers.filter((o) => o.sourceDocumentId === id);
  const lines =
    workspace?.offerLines.filter((l) =>
      offers.some((o) => o.id === l.offerId),
    ) ?? [];
  const labels = {
    uploaded: "Nahráno",
    queued: "Ve frontě",
    processing: "Zpracovává se",
    parsing: "Čte se soubor",
    extracting: "Extrahují se data",
    needs_review: "Ke kontrole",
    ready: "Zpracováno",
    completed: "Zpracováno bez nálezů",
    failed: "Selhalo",
  };
  return (
    <RecordState>
      <div className={pageClass}>
        {id ? (
          !d ? (
            <>
              <Header
                title="Dokument jsme nenašli"
                description="Záznam mohl být odstraněn nebo patří do jiného prohlížeče."
              />
              <Button asChild variant="outline">
                <Link href="/documents">Zpět na dokumenty</Link>
              </Button>
            </>
          ) : (
            <>
              <Link
                href="/documents"
                className="text-sm text-muted-foreground hover:underline"
              >
                ← Dokumenty
              </Link>
              <Header
                title={d.filename}
                description={`${d.format.toUpperCase()} · ${formatDate(d.uploadedAt)} · ${d.demoUpload ? "Lokální metadata" : `Ukázkový dokument · verze ${d.version}`}`}
                action={<DocumentStatusLabel status={d.processingStatus} />}
              />
              <DemoNote />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  asChild
                  className="h-auto min-h-10 whitespace-normal"
                >
                  <Link href={`/suppliers/${encodeURIComponent(d.supplierId)}`}>
                    {records.suppliers.find((s) => s.id === d.supplierId)
                      ?.name ?? "Dodavatel"}
                  </Link>
                </Button>
                <Button
                  variant="outline"
                  asChild
                  className="h-auto min-h-10 whitespace-normal"
                >
                  <Link href={`/projects/${d.projectId}`}>
                    {records.projects.find((p) => p.id === d.projectId)?.name ??
                      "Projekt"}
                  </Link>
                </Button>
                {offers.length > 0 && (
                  <Button variant="outline" asChild>
                    <Link href={`/projects/${d.projectId}?tab=comparison`}>
                      Otevřít porovnání
                    </Link>
                  </Button>
                )}
              </div>
              <section className="rounded-xl border bg-muted/30 p-4">
                <h2 className="text-[15px] font-semibold">
                  Originální soubor není k dispozici
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {d.demoUpload
                    ? d.processingNote
                    : "Demo obsahuje pouze strukturovaná data a připravené odkazy na zdroje. Náhled ani stažení původního souboru nejsou dostupné."}
                </p>
                {!d.demoUpload && d.processingNote && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {d.processingNote}
                  </p>
                )}
              </section>
              <section>
                <h2 className="mb-3 text-base font-medium">
                  {d.demoUpload
                    ? "Extrakce není dostupná"
                    : "Strukturované položky z ukázky"}{" "}
                  <span className="ml-1 text-muted-foreground tabular-nums">
                    {lines.length}
                  </span>
                </h2>
                {!lines.length && (
                  <p className="text-sm text-muted-foreground">
                    Dokument nemá dostupné položky. Stav dokumentu neznamená, že
                    jsou k dispozici extrahovaná data.
                  </p>
                )}
                <div className="space-y-3">
                  {lines.map((l) => {
                    const requirement = workspace?.requirements.find(
                      (r) => r.id === l.requirementId,
                    );
                    const product = workspace?.products.find(
                      (p) => p.id === requirement?.productId,
                    );
                    const offer = offers.find((o) => o.id === l.offerId)!;
                    return (
                      <article
                        id={l.id}
                        key={l.id}
                        className="scroll-mt-20 rounded-xl border p-4"
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-sm font-medium wrap-anywhere">
                              {product?.canonicalName ?? l.originalDescription}
                            </h3>
                            <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">
                              Původní popis: {l.originalDescription}
                            </p>
                          </div>
                          <span className="text-sm tabular-nums">
                            {l.originalPrice === null
                              ? "Cena neuvedena"
                              : `${formatPrice(l.originalPrice)} ${offer.currency} / ${l.originalUnit}`}
                          </span>
                        </div>
                        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                          Požadované množství:{" "}
                          {requirement
                            ? `${requirement.requiredQuantity} ${requirement.requiredUnit}`
                            : "Neuvedeno"}{" "}
                          · Balení: {l.packSize ?? "neuvedeno"} ·{" "}
                          {l.taxTreatment === "excl_vat"
                            ? "Bez DPH"
                            : "Včetně DPH"}
                        </p>
                        <details className="mt-3">
                          <summary className="w-fit cursor-pointer text-sm font-medium">
                            Zdrojové reference ({l.evidence.length})
                          </summary>
                          <dl className="mt-3 space-y-3">
                            {l.evidence.map((e, i) => (
                              <div
                                key={i}
                                className="grid gap-1 rounded-lg bg-muted/50 p-3 text-xs sm:grid-cols-2"
                              >
                                <dt className="font-medium">
                                  <a
                                    href={`#${l.id}`}
                                    className="underline underline-offset-4"
                                  >
                                    {formatLocator(e.sourceLocator)}
                                  </a>
                                  <span className="ml-2 text-muted-foreground">
                                    {e.fieldName}
                                  </span>
                                </dt>
                                <dd className="wrap-anywhere">
                                  {e.originalValue}
                                  <span className="block mt-1 text-muted-foreground">
                                    Extrahováno: {e.extractedValue}
                                  </span>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      </article>
                    );
                  })}
                </div>
              </section>
            </>
          )
        ) : (
          <>
            <Header
              title="Dokumenty"
              description="Nabídky, ceníky a zdrojové dokumenty na jednom místě."
              action={
                <Button onClick={() => setUpload(true)}>
                  <Upload aria-hidden />
                  Přidat dokumenty
                </Button>
              }
            />
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <span className="tabular-nums">
                {allDocuments.length} dokumentů
              </span>
              <span>Napříč nákupními projekty</span>
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <SearchField
                  value={query}
                  onChange={setQuery}
                  label="Hledat dokumenty…"
                />
                <Filter
                  label="Řadit dokumenty"
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: "date", label: "Nejnovější" },
                    { value: "oldest", label: "Nejstarší" },
                    { value: "name", label: "Název A–Z" },
                  ]}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Filter
                  label="Filtrovat projekt"
                  value={project}
                  onChange={setProject}
                  options={[
                    { value: "all", label: "Všechny projekty" },
                    ...projectOptions.map(([value, label]) => ({ value, label })),
                  ]}
                />
                <Filter
                  label="Filtrovat dodavatele"
                  value={supplier}
                  onChange={setSupplier}
                  options={[
                    { value: "all", label: "Všichni dodavatelé" },
                    ...supplierOptions.map(([value, label]) => ({ value, label })),
                  ]}
                />
                <Filter
                  label="Typ souboru"
                  value={format}
                  onChange={setFormat}
                  options={[
                    { value: "all", label: "Všechny typy" },
                    ...["pdf", "xlsx", "csv"].map((value) => ({
                      value,
                      label: value.toUpperCase(),
                    })),
                  ]}
                />
                <Filter
                  label="Stav zpracování"
                  value={status}
                  onChange={setStatus}
                  options={[
                    { value: "all", label: "Všechny stavy" },
                    ...Object.entries(labels)
                      .filter(([s]) =>
                        allDocuments.some((d) => d.processingStatus === s),
                      )
                      .map(([value, label]) => ({ value, label })),
                  ]}
                />
                {active && (
                  <Button variant="ghost" onClick={reset}>
                    Zrušit filtry
                  </Button>
                )}
              </div>
            </div>
            {filtered.length ? (
              <DocumentsTable documents={filtered} records={records} />
            ) : (
              <div className="rounded-xl border">
                <Empty
                  query={query}
                  reset={active ? reset : undefined}
                  title="Zatím tu nejsou žádné dokumenty"
                >
                  <Button onClick={() => setUpload(true)}>
                    Přidat dokumenty
                  </Button>
                </Empty>
              </div>
            )}
            <p
              role="status"
              className="text-xs text-muted-foreground tabular-nums"
            >
              Zobrazeno {filtered.length} z {allDocuments.length}
            </p>
            {/* 401: public demo without an account; 503: no database */}
            {real.error && real.error.status !== 401 && real.error.status !== 503 && (
              <p role="alert" className="text-sm text-destructive">
                Nahrané dokumenty se nepodařilo načíst: {real.error.message}
              </p>
            )}
            <DemoNote />
          </>
        )}
        <UploadDialog open={upload} onOpenChange={setUpload} onUploaded={real.reload} />
      </div>
    </RecordState>
  );
}
