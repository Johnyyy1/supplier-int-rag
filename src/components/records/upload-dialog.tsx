"use client";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import {
  OfferFileFields,
  toUploadedDocuments,
  validateSuppliers,
  type SelectedFile,
} from "@/components/app/offer-file-fields";
import { demoActions } from "@/lib/demo/store";
import { countOf } from "@/lib/format";
import { isUuid, uploadAll, useApi, type RealProject } from "@/lib/uploads";
import { useRecords } from "./use-records";
import { Filter } from "./record-ui";
import { normalize } from "@/lib/records";

const FILES = { one: "soubor", few: "soubory", other: "souborů" };

/**
 * Your projects upload and process the files on the server. Demo projects
 * keep the original behavior: browser-local metadata, nothing uploaded.
 */
export function UploadDialog({
  open,
  onOpenChange,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onUploaded?: () => void;
}) {
  const records = useRecords();
  const realProjects = useApi<{ projects: RealProject[] }>(open ? "/api/projects" : null);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [project, setProject] = useState("none");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const real = isUuid(project);
  const backendAvailable = !realProjects.error;
  const ownProjects = realProjects.data?.projects ?? [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (project === "none") {
      setError("Vyberte projekt.");
      return;
    }
    if (!files.length) {
      setError("Vyberte alespoň jeden soubor.");
      return;
    }
    if (real) {
      const { checked, valid } = validateSuppliers(files);
      setFiles(checked);
      if (!valid) {
        requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
        return;
      }
      setPending(true);
      const results = await uploadAll(project, checked);
      setPending(false);
      onUploaded?.();
      const failed = results.filter((result) => !result.ok);
      if (failed.length) {
        setFiles(checked.filter((file) => failed.some((result) => result.file === file.file)));
        setError(failed.map((result) => `${result.file.name}: ${!result.ok ? result.message : ""}`).join(" "));
        if (failed.length < results.length) toast(`Nahráno: ${countOf(results.length - failed.length, FILES)}`);
        return;
      }
      toast(`Nahráno: ${countOf(results.length, FILES)}`, {
        description: "Zpracování běží na serveru, stav uvidíte v seznamu.",
      });
      setFiles([]);
      onOpenChange(false);
      return;
    }
    const checked = files.map((f) => ({
      ...f,
      supplierError: !records.suppliers.some((s) => normalize(s.name) === normalize(f.supplierName)),
    }));
    setFiles(checked);
    if (checked.some((f) => f.supplierError)) {
      setError("Vyberte existujícího dodavatele ze seznamu, nebo jej nejprve vytvořte v Dodavatelích.");
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    const persisted = demoActions.addUploads(
      toUploadedDocuments(project, checked).map((u) => ({
        ...u,
        supplierId: records.suppliers.find((s) => normalize(s.name) === normalize(u.supplierName))!.id,
      })),
    );
    toast(persisted ? "Metadata dokumentů uložena" : "Metadata jsou dostupná jen v této relaci", {
      description: persisted
        ? "Ukázkový projekt: soubory nebyly odeslány ani zpracovány."
        : "Prohlížeč odmítl uložení. Po obnovení stránky se metadata ztratí.",
    });
    onOpenChange(false);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Přidat dokumenty"
      description={
        real
          ? "Soubory se uloží do soukromého úložiště a zpracují na serveru."
          : "Do vlastního projektu se soubory nahrají a zpracují. Ukázkové projekty uloží jen metadata."
      }
      size="large"
      actions={
        <>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Zrušit
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Nahrávám…" : real ? "Nahrát a zpracovat" : "Uložit metadata"}
          </Button>
        </>
      }
      onSubmit={submit}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-sm font-medium">Projekt</p>
          <Filter
            label="Projekt pro dokumenty"
            value={project}
            onChange={(value) => {
              setProject(value);
              setError("");
            }}
            options={[
              { value: "none", label: "Vyberte projekt" },
              ...ownProjects.map((p) => ({ value: p.id, label: p.name })),
              ...records.projects.map((p) => ({ value: p.id, label: `${p.name} (ukázka)` })),
            ]}
          />
          {backendAvailable && !realProjects.loading && !ownProjects.length && (
            <p className="text-table text-muted-foreground">
              Pro zpracování skutečných souborů nejprve{" "}
              <Link href="/projects/new" className="font-medium text-foreground underline underline-offset-2">
                založte vlastní projekt
              </Link>
              .
            </p>
          )}
        </div>
        <OfferFileFields
          files={files}
          onChange={setFiles}
          supplierOptions={records.suppliers.map((s) => s.name)}
        />
        <p className="rounded-lg bg-muted p-3 text-sm leading-relaxed text-muted-foreground">
          {real
            ? "PDF s textovou vrstvou, XLSX a CSV do 25 MB. Obsah souboru se ověří podle jeho skutečného formátu. Nového dodavatele založíme podle zadaného názvu."
            : "PDF, XLSX a CSV do 25 MB. U ukázkových projektů se originály neukládají a extrakce neproběhne; záznam bude označen jako lokální metadata."}
        </p>
        {!backendAvailable && (
          <p className="text-sm text-muted-foreground">
            Zpracování souborů není na tomto serveru dostupné ({realProjects.error?.message}).
          </p>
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
