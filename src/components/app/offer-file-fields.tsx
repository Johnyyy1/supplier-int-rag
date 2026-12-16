"use client";

import { FileSpreadsheet, FileText, Upload, X } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { UploadedDocument } from "@/lib/demo/store";
import type { DocumentFormat } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

const MAX_SIZE_MB = 25;
const FORMATS: Record<string, DocumentFormat> = { pdf: "pdf", xlsx: "xlsx", csv: "csv" };

export interface SelectedFile {
  id: string;
  file: File;
  format: DocumentFormat;
  supplierName: string;
  supplierError: boolean;
}

export function formatFileSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} kB`
    : `${(bytes / (1024 * 1024)).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} MB`;
}

export function toUploadedDocuments(projectId: string, files: SelectedFile[]): UploadedDocument[] {
  const uploadedAt = new Date().toISOString();
  return files.map(({ id, file, format, supplierName }) => ({
    id,
    projectId,
    supplierName: supplierName.trim(),
    filename: file.name,
    format,
    sizeBytes: file.size,
    uploadedAt,
  }));
}

/** Marks files with no supplier. Returns the updated list and whether all passed. */
export function validateSuppliers(files: SelectedFile[]) {
  const checked = files.map((file) => ({ ...file, supplierError: !file.supplierName.trim() }));
  return { checked, valid: checked.every((file) => !file.supplierError) };
}

/** Real file picker with client validation. Selected files are never uploaded or parsed. */
export function OfferFileFields({
  files,
  onChange,
  supplierOptions,
}: {
  files: SelectedFile[];
  onChange: (files: SelectedFile[]) => void;
  supplierOptions: string[];
}) {
  const inputId = useId();
  const listId = useId();
  const [rejected, setRejected] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  function addFiles(incoming: File[]) {
    const accepted: SelectedFile[] = [];
    const errors: string[] = [];
    for (const file of incoming) {
      const format = FORMATS[file.name.split(".").pop()?.toLowerCase() ?? ""];
      if (!format) {
        errors.push(`${file.name}: nahrajte soubor PDF, XLSX nebo CSV.`);
      } else if (file.size > MAX_SIZE_MB * 1024 * 1024) {
        errors.push(`${file.name}: soubor má ${formatFileSize(file.size)}, limit je ${MAX_SIZE_MB} MB.`);
      } else if (file.size === 0) {
        errors.push(`${file.name}: soubor je prázdný, vyberte jiný.`);
      } else if (files.some((item) => item.file.name === file.name && item.file.size === file.size)) {
        errors.push(`${file.name}: tento soubor už je v seznamu.`);
      } else {
        accepted.push({ id: `upload-${crypto.randomUUID()}`, file, format, supplierName: "", supplierError: false });
      }
    }
    setRejected(errors);
    onChange([...files, ...accepted]);
  }

  return (
    <div className="space-y-3">
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(Array.from(event.dataTransfer.files));
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center rounded-xl border border-dashed border-input bg-control px-4 py-7 text-center transition-colors duration-150 hover:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
          dragging && "bg-primary-subtle",
        )}
      >
        <Upload className="mb-3 size-10 rounded-xl bg-primary-subtle p-2.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
        <span className="text-sm font-medium">Vyberte soubory nebo je sem přetáhněte</span>
        <span className="mt-1 text-table text-muted-foreground">PDF s textem, XLSX nebo CSV, nejvýše {MAX_SIZE_MB}&nbsp;MB</span>
        <input
          id={inputId}
          type="file"
          multiple
          accept=".pdf,.xlsx,.csv"
          className="sr-only"
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </label>

      <div role="status">
        {rejected.length > 0 && (
          <ul className="space-y-1 text-table text-destructive">
            {rejected.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
      </div>

      {files.length > 0 && <p role="status" className="tabular text-table text-muted-foreground">
        Přiřazení dodavatelé: {files.filter(item => item.supplierName.trim()).length} z {files.length}
      </p>}
      {files.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {files.map((item) => {
            const Icon = item.format === "pdf" ? FileText : FileSpreadsheet;
            const supplierId = `${item.id}-supplier`;
            const errorId = `${item.id}-error`;
            return (
              <li key={item.id} className="grid gap-x-3 gap-y-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] sm:items-start">
                <div className="flex min-w-0 items-center gap-2 sm:min-h-8">
                  <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                  <span className="min-w-0 truncate text-sm" title={item.file.name}>{item.file.name}</span>
                  <span className="tabular shrink-0 text-xs text-muted-foreground">{formatFileSize(item.file.size)}</span>
                </div>
                <div>
                  <Label htmlFor={supplierId} className="sr-only">
                    Dodavatel souboru {item.file.name}
                  </Label>
                  <Input
                    id={supplierId}
                    list={listId}
                    value={item.supplierName}
                    placeholder="Dodavatel"
                    aria-invalid={item.supplierError || undefined}
                    aria-describedby={item.supplierError ? errorId : undefined}
                    className="text-base md:text-sm"
                    onChange={(event) =>
                      onChange(
                        files.map((candidate) =>
                          candidate.id === item.id
                            ? { ...candidate, supplierName: event.target.value, supplierError: false }
                            : candidate,
                        ),
                      )
                    }
                  />
                  {item.supplierError && (
                    <p id={errorId} className="mt-1 text-xs text-destructive">
                      Přiřaďte souboru dodavatele.
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="justify-self-end"
                  aria-label={`Odebrat soubor ${item.file.name}`}
                  onClick={() => onChange(files.filter((candidate) => candidate.id !== item.id))}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <datalist id={listId}>
        {supplierOptions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </div>
  );
}
