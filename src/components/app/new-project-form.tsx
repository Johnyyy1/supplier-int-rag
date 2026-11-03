"use client";

import { Info } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { demoActions } from "@/lib/demo/store";
import type { Currency } from "@/lib/domain/types";
import { uploadAll } from "@/lib/uploads";
import { createProjectOrDraft } from "./create-project";
import { OfferFileFields, toUploadedDocuments, validateSuppliers, type SelectedFile } from "./offer-file-fields";

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs leading-normal text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function NewProjectForm({ supplierOptions }: { supplierOptions: string[] }) {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState(false);
  const [currency, setCurrency] = useState<Currency>("CZK");
  const [items, setItems] = useState("");
  const [deadline, setDeadline] = useState("");
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const nameMissing = !name.trim();
    const { checked, valid } = validateSuppliers(files);
    setNameError(nameMissing);
    setFiles(checked);
    if (nameMissing) {
      nameRef.current?.focus();
      return;
    }
    if (!valid) {
      // Wait for the invalid state to render before moving focus to it.
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setError("");
    setPending(true);
    try {
      const project = await createProjectOrDraft({
        name: name.trim(),
        baseCurrency: currency,
        requestedItems: items.trim(),
        deliveryDeadline: deadline || null,
      });
      if (project.draft) {
        demoActions.addUploads(toUploadedDocuments(project.id, checked));
        toast("Koncept založen v tomto prohlížeči", { description: "Zpracování souborů není na tomto serveru dostupné." });
      } else {
        // A real, persisted project; files upload and process on the server.
        const failed = (await uploadAll(project.id, checked)).filter((result) => !result.ok);
        if (failed.length)
          toast.error("Některé soubory se nepodařilo nahrát", {
            description: failed.map((result) => `${result.file.name}: ${!result.ok && result.message}`).join(" "),
          });
        else toast("Projekt založen", { description: checked.length ? "Nabídky se zpracovávají na serveru." : undefined });
      }
      router.push(`/projects/${project.id}`);
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl leading-tight font-medium tracking-[-0.015em]">Nové porovnání</h1>
        <p className="mt-1 text-sm text-muted-foreground">Založte nákupní projekt a přiřaďte k němu nabídky dodavatelů.</p>
      </div>

      <form ref={formRef} onSubmit={submit} noValidate className="space-y-6">
        <section aria-labelledby="project-details" className="space-y-4 rounded-xl border bg-card p-5">
          <h2 id="project-details" className="text-sm font-medium">Projekt</h2>
          <Field label="Název projektu" htmlFor="project-name">
            <Input
              ref={nameRef}
              id="project-name"
              name="project-name"
              autoComplete="off"
              value={name}
              placeholder="Nákup kabelů — prosinec 2026"
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? "project-name-error" : undefined}
              className="text-base md:text-sm"
              onChange={(event) => {
                setName(event.target.value);
                setNameError(false);
              }}
            />
            {nameError && (
              <p id="project-name-error" className="text-xs text-destructive">
                Zadejte název projektu.
              </p>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Referenční měna" htmlFor="currency">
              <Select value={currency} onValueChange={(value) => setCurrency(value as Currency)}>
                <SelectTrigger id="currency" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CZK">CZK, česká koruna</SelectItem>
                  <SelectItem value="EUR">EUR, euro</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Termín dodání (nepovinné)" htmlFor="deadline">
              <Input
                id="deadline"
                type="date"
                value={deadline}
                className="text-base md:text-sm"
                onChange={(event) => setDeadline(event.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Požadované produkty (nepovinné)"
            htmlFor="items"
            hint="Každý produkt na samostatný řádek. Seznam můžete sestavit i později z položek v nabídkách."
          >
            <Textarea
              id="items"
              rows={4}
              value={items}
              placeholder={"Kabel CYKY-J 3×2,5, 800 m\nJistič B16/1, 120 ks"}
              className="text-base md:text-sm"
              onChange={(event) => setItems(event.target.value)}
            />
          </Field>
        </section>

        <section aria-labelledby="offer-files" className="space-y-4 rounded-xl border bg-card p-5">
          <h2 id="offer-files" className="text-sm font-medium">Nabídky dodavatelů (nepovinné)</h2>
          <OfferFileFields files={files} onChange={setFiles} supplierOptions={supplierOptions} />
          <p className="flex gap-2 rounded-lg bg-muted p-3 text-table leading-normal text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            Soubory se uloží do soukromého úložiště a zpracují na serveru: přečte se jejich obsah a model navrhne položky s odkazy na zdroj. Nejisté údaje označíme ke kontrole.
          </p>
        </section>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="lg" className="px-3" asChild>
            <Link href="/dashboard">Zrušit</Link>
          </Button>
          <Button type="submit" size="lg" className="px-3" disabled={pending}>
            {pending ? "Zakládám…" : "Založit projekt"}
          </Button>
        </div>
      </form>
    </div>
  );
}
