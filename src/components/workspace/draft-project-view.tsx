"use client";

import { ArrowRight, FolderSearch, Info, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useRecords } from "@/components/records/use-records";
import { AddOffersDialog } from "@/components/app/add-offers-dialog";
import { formatFileSize } from "@/components/app/offer-file-fields";
import { DocumentStatusLabel, ProjectStatusLabel } from "@/components/status";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { useDemoState } from "@/lib/demo/store";
import { formatDate } from "@/lib/format";
import { FormatIcon } from "./evidence-panel";

/** A project created in this browser. It has no processed data, and it says so. */
export function DraftProjectView({ id }: { id: string }) {
  const { drafts, uploads } = useDemoState();
  const records = useRecords();
  const [addOpen, setAddOpen] = useState(false);
  const draft = drafts.find((candidate) => candidate.id === id);

  if (!draft) {
    return (
      <StateMessage
        icon={FolderSearch}
        title="Tento koncept v prohlížeči nemáme"
        description="Koncepty se ukládají jen v prohlížeči, kde vznikly. Mohly být odstraněny obnovením ukázkových dat."
        className="min-h-[60dvh] justify-center"
      >
        <Button asChild>
          <Link href="/projects">Zobrazit projekty</Link>
        </Button>
      </StateMessage>
    );
  }

  const files = uploads.filter((upload) => upload.projectId === id);
  const items = draft.requestedItems.split("\n").map((line) => line.trim()).filter(Boolean);

  return (
    <div className="max-w-4xl space-y-6 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl leading-tight font-medium tracking-[-0.01em] wrap-anywhere">{draft.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-table text-muted-foreground">
            <ProjectStatusLabel status="draft" />
            <span>{draft.baseCurrency}</span>
            <span className="tabular">Založeno {formatDate(draft.createdAt)}</span>
            {draft.deliveryDeadline && <span className="tabular">Termín dodání {formatDate(draft.deliveryDeadline)}</span>}
          </div>
        </div>
        <Button size="lg" className="px-3" onClick={() => setAddOpen(true)}>
          <Plus aria-hidden="true" />
          Přidat nabídky
        </Button>
      </header>

      <p className="flex gap-2 rounded-lg bg-muted p-3 text-sm leading-normal text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          Porovnání zatím nevzniklo. Zpracování nabídek vyžaduje backend, který není součástí této ukázky. Hotový výstup si prohlédněte v{" "}
          <Link href="/projects/nakup-listopad-2026" className="font-medium text-foreground underline underline-offset-2">
            ukázkovém projektu
            <ArrowRight className="ms-0.5 inline size-3.5" aria-hidden="true" />
          </Link>
          .
        </span>
      </p>

      <section aria-labelledby="draft-files" className="overflow-hidden rounded-xl border bg-card">
        <h2 id="draft-files" className="border-b px-4 py-3 text-sm font-medium">Nabídky dodavatelů</h2>
        {files.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Zatím žádné soubory. Přidejte první nabídku.</p>
        ) : (
          <ul className="divide-y">
            {files.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4">
                <div className="flex min-w-0 gap-2.5">
                  <FormatIcon format={file.format} className="mt-0.5" />
                  <div className="min-w-0">
                    <Link href={`/documents/${file.id}`} className="text-sm font-medium wrap-anywhere hover:underline">{file.filename}</Link>
                    <p className="tabular mt-0.5 text-xs text-muted-foreground">
                      {records.suppliers.find(s => s.id === records.documents.find(d => d.id === file.id)?.supplierId)?.name ?? file.supplierName} · {formatFileSize(file.sizeBytes)} · soubor nebyl zpracován
                    </p>
                  </div>
                </div>
                <DocumentStatusLabel status="uploaded" />
              </li>
            ))}
          </ul>
        )}
      </section>

      {draft.description && <section className="rounded-xl border bg-card p-4"><h2 className="text-sm font-medium">Popis projektu</h2><p className="mt-2 whitespace-pre-wrap text-sm wrap-anywhere">{draft.description}</p></section>}

      <section aria-labelledby="draft-items" className="overflow-hidden rounded-xl border bg-card">
        <h2 id="draft-items" className="border-b px-4 py-3 text-sm font-medium">Požadované produkty</h2>
        {items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Seznam není vyplněný. Lze ho sestavit později z položek v nabídkách.</p>
        ) : (
          <ul className="divide-y text-sm">
            {items.map((item, index) => (
              <li key={`${item}-${index}`} className="px-4 py-2.5 wrap-anywhere">{item}</li>
            ))}
          </ul>
        )}
      </section>

      <AddOffersDialog open={addOpen} onOpenChange={setAddOpen} projectId={id} supplierOptions={[]} />
    </div>
  );
}
