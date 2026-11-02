"use client";

import { useState } from "react";
import { AppDialog, AppDialogBody, AppDialogFooter, ConfirmDialog, FormDialog } from "@/components/ui/app-dialog";
import { CreateProjectDialog } from "@/components/app/create-project-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const examples = ["Informace", "Odstranění projektu", "Nové porovnání", "Odesílání", "Chyba validace", "Dlouhý obsah", "Mobilní šířka"];
export function DialogPlayground() {
  const [active, setActive] = useState<number | null>(null);
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = (open: boolean) => { if (!open) setActive(null); };
  return <main className="mx-auto max-w-3xl space-y-6 p-6">
    <h1 className="text-2xl font-medium">Dialogy</h1>
    <p className="text-sm text-muted-foreground">Vývojový přehled povrchů, formulářů a stavů.</p>
    <Button variant="outline" onClick={() => { document.documentElement.classList.toggle("dark", !dark); setDark(!dark); }}>{dark ? "Světlý režim" : "Tmavý režim"}</Button>
    <div className="flex flex-wrap gap-3">{examples.map((label, index) => <Button key={label} variant="outline" onClick={() => setActive(index)}>{label}</Button>)}</div>
    <CreateProjectDialog open={active === 2} onOpenChange={close} />
    <ConfirmDialog open={active === 1} onOpenChange={close} title="Odstranit projekt?" description="Projekt a jeho související data budou trvale odstraněna. Tuto akci nelze vrátit zpět." onConfirm={async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); }} />
    <FormDialog open={active === 3 || active === 4} onOpenChange={close} loading={busy} title={active === 4 ? "Zkontrolujte údaje" : "Uložit změny"} description="Ukázka formuláře a jeho zpětné vazby."
      onSubmit={async (event) => { event.preventDefault(); if (busy || active === 4) return; setBusy(true); await new Promise((resolve) => setTimeout(resolve, 2500)); setBusy(false); close(false); }}
      actions={<><Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>Zrušit</Button><Button disabled={busy}>{busy ? "Ukládání…" : "Uložit"}</Button></>}>
      <Label htmlFor="example-name">Název projektu</Label><Input id="example-name" className="mt-2 text-base sm:text-sm" disabled={busy} aria-invalid={active === 4} aria-describedby={active === 4 ? "example-error" : undefined} />
      {active === 4 && <p id="example-error" className="mt-2 text-sm text-destructive">Zadejte název projektu.</p>}
    </FormDialog>
    <AppDialog open={active === 0 || active === 5 || active === 6} onOpenChange={close} title={active === 5 ? "Jak funguje porovnání" : "Vše na jednom místě"} description="Projekt spojuje nabídky a podklady pro vaše rozhodnutí." contentProps={{ className: active === 6 ? "sm:max-w-[343px]" : undefined }}>
      <AppDialogBody className="space-y-4 text-sm leading-relaxed">{Array.from({ length: active === 5 ? 20 : 1 }, (_, i) => <p key={i}>Nahrajte nabídky dodavatelů, ověřte shody produktů a porovnejte ceny i dodací podmínky. Každý závěr můžete dohledat v původních podkladech.</p>)}</AppDialogBody>
      <AppDialogFooter><Button onClick={() => close(false)}>Rozumím</Button></AppDialogFooter>
    </AppDialog>
  </main>;
}
