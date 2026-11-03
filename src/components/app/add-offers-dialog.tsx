"use client";

import { Info } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { demoActions } from "@/lib/demo/store";
import { countOf } from "@/lib/format";
import { isUuid, uploadAll } from "@/lib/uploads";
import { OfferFileFields, toUploadedDocuments, validateSuppliers, type SelectedFile } from "./offer-file-fields";

export function AddOffersDialog({
  open,
  onOpenChange,
  projectId,
  supplierOptions,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  supplierOptions: string[];
  onUploaded?: () => void;
}) {
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [noFilesError, setNoFilesError] = useState(false);
  const [pending, setPending] = useState(false);
  // Real projects (UUIDs) upload and process files; demo projects keep browser-local metadata only.
  const real = isUuid(projectId);

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setFiles([]);
      setNoFilesError(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (files.length === 0) {
      setNoFilesError(true);
      return;
    }
    const { checked, valid } = validateSuppliers(files);
    setFiles(checked);
    if (!valid) {
      const form = event.currentTarget;
      requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (real) {
      setPending(true);
      const results = await uploadAll(projectId, checked);
      setPending(false);
      const failed = results.filter((result) => !result.ok);
      onUploaded?.();
      if (failed.length) {
        setFiles(checked.filter((file) => failed.some((result) => result.file === file.file)));
        toast.error(`Nenahráno: ${countOf(failed.length, { one: "soubor", few: "soubory", other: "souborů" })}`, {
          description: failed.map((result) => `${result.file.name}: ${!result.ok && result.message}`).join(" "),
        });
        return;
      }
      toast(`Nahráno: ${countOf(checked.length, { one: "soubor", few: "soubory", other: "souborů" })}`, {
        description: "Zpracování běží na serveru, stav se aktualizuje sám.",
      });
      close(false);
      return;
    }
    demoActions.addUploads(toUploadedDocuments(projectId, checked));
    toast(`Přidáno: ${countOf(checked.length, { one: "soubor", few: "soubory", other: "souborů" })}`, {
      description: "Zpracování vyžaduje backend, porovnání se proto nezmění.",
    });
    close(false);
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Přidat nabídky</DialogTitle>
          <DialogDescription>Vyberte soubory a přiřaďte k nim dodavatele.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <OfferFileFields
            files={files}
            onChange={(next) => {
              setFiles(next);
              if (next.length > 0) setNoFilesError(false);
            }}
            supplierOptions={supplierOptions}
          />
          {noFilesError && (
            <p role="alert" className="text-table text-destructive">Vyberte alespoň jeden soubor.</p>
          )}
          <p className="flex gap-2 rounded-lg bg-muted p-3 text-table leading-normal text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {real
              ? "Soubory se uloží do soukromého úložiště a zpracují na serveru. Nového dodavatele založíme podle zadaného názvu."
              : "Ukázkový projekt soubory nezpracovává ani nikam neodesílá. Uloží jen název a dodavatele."}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" className="px-3" onClick={() => close(false)}>
              Zrušit
            </Button>
            <Button type="submit" size="lg" className="px-3" disabled={pending}>
              {pending ? "Nahrávám…" : "Přidat nabídky"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
