import Link from "next/link";
import { Info, Plus } from "lucide-react";
import { formatFileSize } from "@/components/app/offer-file-fields";
import { DocumentStatusLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import type { UploadedDocument } from "@/lib/demo/store";
import type { ProcessingStatus, ProjectWorkspace } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { FormatIcon } from "./evidence-panel";

interface DocumentRow {
  id: string;
  filename: string;
  format: "pdf" | "xlsx" | "csv";
  supplier: string;
  status: ProcessingStatus;
  note: string | null;
  meta: string;
  uploadedAt: string;
}

export function DocumentsTab({
  workspace,
  uploads,
  onAdd,
}: {
  workspace: ProjectWorkspace;
  uploads: UploadedDocument[];
  onAdd: () => void;
}) {
  const rows: DocumentRow[] = [
    ...uploads.map((upload) => ({
      id: upload.id,
      filename: upload.filename,
      format: upload.format,
      supplier: upload.supplierName,
      status: "uploaded" as const,
      note: "Soubor nebyl zpracován ani odeslán. Extrakce vyžaduje backend.",
      meta: formatFileSize(upload.sizeBytes),
      uploadedAt: upload.uploadedAt,
    })),
    ...workspace.documents.map((document) => ({
      id: document.id,
      filename: document.filename,
      format: document.format,
      supplier: workspace.suppliers.find((supplier) => supplier.id === document.supplierId)?.shortName ?? "—",
      status: document.processingStatus,
      note: document.processingNote,
      meta: `Verze ${document.version}`,
      uploadedAt: document.uploadedAt,
    })),
  ];

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 px-4 pt-3 pb-6 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">Dokumenty</h2>
          <p className="mt-0.5 text-table text-muted-foreground">Selhání jednoho souboru neblokuje zbytek projektu.</p>
        </div>
        <Button variant="outline" size="lg" className="px-3" onClick={onAdd}>
          <Plus aria-hidden="true" />
          Přidat nabídky
        </Button>
      </div>
      <p className="flex gap-2 rounded-lg bg-muted p-3 text-table leading-normal text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        Stavy ukázkových dokumentů jsou předem připravené. Nad smyšlenými soubory neběžela žádná skutečná extrakce.
      </p>
      <ul className="divide-y card">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-x-4 gap-y-1 p-4 md:grid-cols-[minmax(0,1fr)_7rem_8.5rem] md:items-start">
            <div className="flex min-w-0 gap-2.5">
              <FormatIcon format={row.format} className="mt-0.5" />
              <div className="min-w-0">
                <Link href={`/documents/${row.id}`} className="text-sm font-medium wrap-anywhere hover:underline">{row.filename}</Link>
                <p className="tabular mt-0.5 text-xs text-muted-foreground">
                  {row.supplier} · {row.format.toUpperCase()} · {row.meta}
                </p>
                {row.note && (
                  <p className={`mt-1.5 max-w-[70ch] text-table leading-normal ${row.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
                    {row.note}
                  </p>
                )}
              </div>
            </div>
            <p className="tabular text-table text-muted-foreground max-md:ps-6.5 md:text-end">{formatDate(row.uploadedAt)}</p>
            <div className="max-md:ps-6.5 md:text-end">
              <DocumentStatusLabel status={row.status} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
