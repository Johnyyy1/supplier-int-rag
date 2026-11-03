"use client";
import { useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import {
  OfferFileFields,
  toUploadedDocuments,
  type SelectedFile,
} from "@/components/app/offer-file-fields";
import { demoActions } from "@/lib/demo/store";
import { useRecords } from "./use-records";
import { Filter } from "./record-ui";
import { normalize } from "@/lib/records";
export function UploadDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const records = useRecords();
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [project, setProject] = useState("none");
  const [error, setError] = useState("");
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Přidat dokumenty"
      description="Demo evidence · uloží se pouze metadata, nikoli obsah souborů."
      size="large"
      actions={
        <>
          <Button
            variant="outline"
            type="button"
            onClick={() => onOpenChange(false)}
          >
            Zrušit
          </Button>
          <Button
            type="submit"
            disabled={!records.projects.length || !records.suppliers.length}
          >
            Uložit metadata
          </Button>
        </>
      }
      onSubmit={(e) => {
        e.preventDefault();
        if (project === "none") {
          setError("Vyberte projekt.");
          return;
        }
        if (!files.length) {
          setError("Vyberte alespoň jeden soubor.");
          return;
        }
        const checked = files.map((f) => ({
          ...f,
          supplierError: !records.suppliers.some(
            (s) => normalize(s.name) === normalize(f.supplierName),
          ),
        }));
        setFiles(checked);
        if (checked.some((f) => f.supplierError)) {
          setError(
            "Vyberte existujícího dodavatele ze seznamu, nebo jej nejprve vytvořte v Dodavatelích.",
          );
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
          );
          return;
        }
        const persisted = demoActions.addUploads(
          toUploadedDocuments(project, checked).map((u) => ({
            ...u,
            supplierId: records.suppliers.find(
              (s) => normalize(s.name) === normalize(u.supplierName),
            )!.id,
          })),
        );
        toast(
          persisted
            ? "Metadata dokumentů uložena"
            : "Metadata jsou dostupná jen v této relaci",
          {
            description: persisted
              ? "Soubory nebyly odeslány ani zpracovány."
              : "Prohlížeč odmítl uložení. Po obnovení stránky se metadata ztratí.",
          },
        );
        onOpenChange(false);
      }}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-sm font-medium">Projekt</p>
          <Filter
            label="Projekt pro dokumenty"
            value={project}
            onChange={setProject}
            options={[
              { value: "none", label: "Vyberte projekt" },
              ...records.projects.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        </div>
        <OfferFileFields
          files={files}
          onChange={setFiles}
          supplierOptions={records.suppliers.map((s) => s.name)}
        />
        <p className="rounded-lg bg-muted p-3 text-sm leading-relaxed text-muted-foreground">
          PDF, XLSX a CSV do 25 MB. Originály se neukládají a extrakce není
          dostupná. Záznam bude mít stav „Nahráno“ a bude označen jako lokální
          metadata.
        </p>
        {!records.projects.length && (
          <p className="text-sm">Nejprve vytvořte projekt.</p>
        )}
        {!records.suppliers.length && (
          <p className="text-sm">Nejprve vytvořte dodavatele.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </FormDialog>
  );
}
