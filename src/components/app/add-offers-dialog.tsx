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
import { OfferFileFields, toUploadedDocuments, validateSuppliers, type SelectedFile } from "./offer-file-fields";

export function AddOffersDialog({
  open,
  onOpenChange,
  projectId,
  supplierOptions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  supplierOptions: string[];
}) {
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [noFilesError, setNoFilesError] = useState(false);

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setFiles([]);
      setNoFilesError(false);
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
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
            Tato ukázka soubory nezpracovává ani nikam neodesílá. Uloží jen název a dodavatele.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" className="px-3" onClick={() => close(false)}>
              Zrušit
            </Button>
            <Button type="submit" size="lg" className="px-3">Přidat nabídky</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
