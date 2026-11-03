"use client";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { demoActions } from "@/lib/demo/store";
import { validateSupplier } from "@/lib/records";
import type { Supplier } from "@/lib/domain/types";
import { useRecords } from "./use-records";

export function SupplierDialog({
  supplier,
  open,
  onOpenChange,
}: {
  supplier?: Supplier;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const records = useRecords();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      loading={pending}
      title={supplier ? "Upravit dodavatele" : "Nový dodavatel"}
      description="Demo evidence v tomto prohlížeči. Kontaktní údaje jsou volitelné."
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Zrušit
          </Button>
          <Button type="submit" loading={pending}>
            Uložit dodavatele
          </Button>
        </>
      }
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy.current) return;
        const form = e.currentTarget;
        const data = Object.fromEntries(
          [...new FormData(form)].map(([k, v]) => [k, String(v).trim()]),
        );
        const next: Supplier = {
          ...supplier,
          id: supplier?.id ?? `supplier-${crypto.randomUUID()}`,
          workspaceId: supplier?.workspaceId ?? "ws-demo",
          name: data.name,
          shortName: data.name,
          ...data,
        };
        const invalid = validateSupplier(next, records.suppliers);
        setErrors(invalid);
        if (Object.keys(invalid).length) {
          requestAnimationFrame(() =>
            form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
          );
          return;
        }
        busy.current = true;
        setPending(true);
        try {
          demoActions.saveSupplier(next);
          toast("Dodavatel uložen", {
            description:
              "Změny jsou uloženy v demo prostoru tohoto prohlížeče.",
          });
          onOpenChange(false);
        } catch {
          setErrors({
            save: "Dodavatele nelze uložit. Povolte místní úložiště prohlížeče a zkuste to znovu.",
          });
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      <div className="space-y-4">
        {errors.save && (
          <p role="alert" className="text-sm text-destructive">
            {errors.save}
          </p>
        )}
        {(
          [
            ["name", "Název dodavatele", "text", "organization"],
            ["email", "Kontaktní e-mail", "email", "email"],
            ["contactPerson", "Kontaktní osoba", "text", "name"],
            ["phone", "Telefon", "tel", "tel"],
            ["website", "Web", "url", "url"],
          ] as const
        ).map(([key, label, type, autoComplete]) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`supplier-${key}`}>
              {label}
              {key === "name" ? " *" : ""}
            </Label>
            <Input
              id={`supplier-${key}`}
              name={key}
              type={type}
              autoComplete={autoComplete}
              autoFocus={key === "name"}
              required={key === "name"}
              maxLength={250}
              defaultValue={supplier?.[key] ?? ""}
              aria-invalid={!!errors[key]}
              aria-describedby={errors[key] ? `error-${key}` : undefined}
            />
            {errors[key] && (
              <p id={`error-${key}`} className="text-sm text-destructive">
                {errors[key]}
              </p>
            )}
          </div>
        ))}
        <div className="space-y-1.5">
          <Label htmlFor="supplier-notes">Interní poznámky</Label>
          <Textarea
            id="supplier-notes"
            name="notes"
            maxLength={5000}
            defaultValue={supplier?.notes ?? ""}
          />
        </div>
      </div>
    </FormDialog>
  );
}
