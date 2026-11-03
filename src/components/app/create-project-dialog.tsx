"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { FormDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDemoState } from "@/lib/demo/store";
import { createProjectOrDraft } from "./create-project";
import type { Currency } from "@/lib/domain/types";

export function CreateProjectDialog({ open, onOpenChange, trigger }: { open: boolean; onOpenChange: (open: boolean) => void; trigger?: ReactNode }) {
  useDemoState();
  const router = useRouter();
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<Currency>("CZK");
  const [deadline, setDeadline] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  return <FormDialog open={open} onOpenChange={onOpenChange} trigger={trigger} loading={loading}
    title="Nové porovnání" description="Založte projekt. Nabídky dodavatelů přidáte v dalším kroku."
    contentProps={{ onOpenAutoFocus: (event) => { event.preventDefault(); submitted.current = false; setLoading(false); nameRef.current?.focus(); } }}
    onSubmit={(event) => {
      event.preventDefault();
      if (submitted.current) return;
      if (!name.trim()) { setError("Zadejte název projektu."); nameRef.current?.focus(); return; }
      submitted.current = true;
      setLoading(true);
      createProjectOrDraft({ name: name.trim(), baseCurrency: currency, requestedItems: "", description: description.trim(), deliveryDeadline: deadline || null })
        .then(({ id: projectId, draft }) => {
          toast(draft ? "Koncept založen v tomto prohlížeči" : "Projekt založen", { description: draft ? "Zpracování souborů není na tomto serveru dostupné." : undefined });
          onOpenChange(false);
          setName(""); setCurrency("CZK"); setDeadline(""); setDescription("");
          router.push(`/projects/${projectId}`);
        })
        .catch((e: Error) => { setError(e.message); submitted.current = false; setLoading(false); });
    }}
    actions={<><Button type="button" variant="outline" disabled={loading} onClick={() => onOpenChange(false)}>Zrušit</Button><Button type="submit" loading={loading}>Vytvořit projekt</Button></>}>
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Název projektu</Label>
        <Input ref={nameRef} id={`${id}-name`} name="name" required autoComplete="off" placeholder="Nákup kabelů — prosinec 2026" value={name} disabled={loading} className="h-10 text-base sm:text-sm"
          aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => { setName(event.target.value); setError(""); }} />
        {error && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor={`${id}-currency`}>Referenční měna</Label>
          <Select value={currency} disabled={loading} onValueChange={(value) => setCurrency(value as Currency)}>
            <SelectTrigger id={`${id}-currency`} className="h-10 w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="CZK">CZK, česká koruna</SelectItem><SelectItem value="EUR">EUR, euro</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="space-y-2"><Label htmlFor={`${id}-date`}>Termín dodání <span className="font-normal text-muted-foreground">(nepovinné)</span></Label>
          <Input id={`${id}-date`} name="deadline" type="date" value={deadline} disabled={loading} onChange={(event) => setDeadline(event.target.value)} className="h-10 text-base sm:text-sm" />
        </div>
      </div>
      <div className="space-y-2"><Label htmlFor={`${id}-description`}>Popis <span className="font-normal text-muted-foreground">(nepovinné)</span></Label>
        <Textarea id={`${id}-description`} name="description" value={description} disabled={loading} onChange={(event) => setDescription(event.target.value)} rows={3} placeholder="Kontext nákupu nebo požadavky na dodání…" className="resize-y text-base sm:text-sm" />
      </div>
    </div>
  </FormDialog>;
}

export function NewComparisonButton() {
  const [open, setOpen] = useState(false);
  return <CreateProjectDialog open={open} onOpenChange={setOpen} trigger={<Button size="lg" className="px-3"><Plus aria-hidden="true" />Nové porovnání</Button>} />;
}
