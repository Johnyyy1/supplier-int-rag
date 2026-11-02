"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MoreHorizontal, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { AppDialog, AppDialogBody, AppDialogFooter } from "@/components/ui/app-dialog";
import { OfferFileFields, type SelectedFile } from "@/components/app/offer-file-fields";

const variants = ["default", "secondary", "outline", "ghost", "destructive", "link"] as const;

export function ComponentPlayground() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const wasDark = document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    return () => { document.documentElement.classList.toggle("dark", wasDark); };
  }, [dark]);
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(true);
  const [loading, setLoading] = useState(false);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  return <div className={dark ? "dark" : ""}>
    <main className="min-h-dvh bg-background px-4 py-10 text-foreground sm:px-8">
      <div className="mx-auto max-w-5xl space-y-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div><p className="mb-2 text-xs font-medium text-muted-foreground">SUPPLIER INTELLIGENCE · DEVELOPMENT</p><h1 className="text-2xl font-semibold tracking-tight">Základy rozhraní</h1><p className="mt-2 text-sm text-muted-foreground">Sdílené komponenty, stavy a povrchy. Tab pro fokus, podržení pro stisk.</p></div>
          <Button variant="outline" aria-pressed={dark} onClick={() => setDark(!dark)}>{dark ? "Světlý režim" : "Tmavý režim"}</Button>
        </header>
        <section aria-labelledby="surfaces" className="space-y-3"><h2 id="surfaces" className="text-sm font-semibold">Povrchy a elevace</h2><div className="grid gap-4 sm:grid-cols-3">{["bg-sidebar", "bg-card shadow-control", "bg-popover shadow-floating"].map((surface, i) => <div key={surface} className={`rounded-xl border p-5 ${surface}`}><p className="text-sm font-medium">{["Postranní panel", "Karta / panel", "Plovoucí povrch"][i]}</p><p className="mt-2 text-sm text-muted-foreground tabular-nums">125 480,50 Kč · 240 ks</p></div>)}</div></section>
        <section aria-labelledby="buttons" className="rounded-2xl border bg-card p-5"><h2 id="buttons" className="mb-4 text-sm font-semibold">Tlačítka</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs text-muted-foreground">{["Varianta", "Výchozí / interaktivní", "Zakázané", "Načítání"].map(x => <th key={x} className="p-2 font-medium">{x}</th>)}</tr></thead><tbody>{variants.map(variant => <tr key={variant} className="border-t"><th className="p-2 text-xs font-medium">{variant}</th><td className="p-2"><Button variant={variant}><Plus aria-hidden="true" />Vytvořit</Button></td><td className="p-2"><Button variant={variant} disabled>Vytvořit</Button></td><td className="p-2"><Button variant={variant} loading>Vytvořit</Button></td></tr>)}</tbody></table></div><div className="mt-5 flex flex-wrap gap-4 border-t pt-5">{["Výchozí", "Hover", "Fokus", "Stisk"].map((state, index) => <div key={state} className="space-y-2"><p className="text-xs text-muted-foreground">{state}</p><Button tabIndex={-1} aria-hidden="true" className={["", "bg-[color-mix(in_oklch,var(--primary),var(--foreground)_10%)]", "outline-solid outline-2 outline-ring outline-offset-3", "scale-[.96]"][index]}>Vytvořit</Button></div>)}</div><div className="mt-5 flex flex-wrap items-center gap-3"><Button size="sm">Malé</Button><Button>Standardní</Button><Button size="lg">Velké</Button><Button variant="outline" size="icon" aria-label="Další možnosti"><MoreHorizontal /></Button><Button loading={loading} onClick={() => setLoading(true)}>Test načítání</Button><Button variant="ghost" onClick={() => setLoading(false)}>Obnovit</Button></div></section>
        <section aria-labelledby="fields" className="rounded-2xl border bg-card p-5"><h2 id="fields" className="mb-5 text-sm font-semibold">Formuláře</h2><div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="name">Název projektu</Label><Input id="name" placeholder="Nákup kabelů" /><p className="text-xs text-muted-foreground">Krátký a výstižný název.</p></div>
          <div className="space-y-2"><Label htmlFor="search">Vyhledávání</Label><div className="relative"><Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input id="search" type="search" placeholder="Hledat dodavatele…" className="ps-9" /></div></div>
          <div className="space-y-2"><Label htmlFor="currency">Měna</Label><Select defaultValue="CZK"><SelectTrigger id="currency" className="w-full"><SelectValue /></SelectTrigger><SelectContent position="popper"><SelectItem value="CZK">CZK — Česká koruna</SelectItem><SelectItem value="EUR">EUR — Euro</SelectItem><SelectItem value="USD" disabled>USD — Nedostupné</SelectItem></SelectContent></Select></div>
          <div className="space-y-2"><Label htmlFor="date">Termín dodání</Label><Input id="date" type="date" defaultValue="2026-12-01" /></div>
          <div className="space-y-2"><Label htmlFor="error">Chybový stav</Label><Input id="error" aria-invalid="true" aria-describedby="error-help" defaultValue="" /><p id="error-help" className="text-xs text-destructive">Zadejte název projektu.</p></div>
          <div className="space-y-2"><Label htmlFor="disabled">Zakázané pole</Label><Input id="disabled" disabled defaultValue="Pouze pro čtení" /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="notes">Poznámka</Label><Textarea id="notes" placeholder="Kontext nákupu nebo požadavky na dodání…" rows={3} /></div>
          <div className="flex items-center gap-3"><Checkbox id="check" checked={checked} onCheckedChange={value => setChecked(value === true)} /><Label htmlFor="check">Zahrnout dopravu</Label></div><div className="flex items-center gap-3"><Checkbox id="check-disabled" disabled /><Label htmlFor="check-disabled">Nedostupná možnost</Label></div>
          <div className="sm:col-span-2"><OfferFileFields files={files} onChange={setFiles} supplierOptions={["Sonepar", "ELKOV"]} /></div>
        </div></section>
        <section aria-labelledby="floating" className="rounded-2xl border bg-card p-5"><h2 id="floating" className="mb-4 text-sm font-semibold">Plovoucí prvky</h2><div className="flex flex-wrap gap-3"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline">Možnosti<MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger><DropdownMenuContent className={dark ? "dark min-w-52" : "min-w-52"}><DropdownMenuItem>Upravit projekt</DropdownMenuItem><DropdownMenuCheckboxItem checked={checked} onCheckedChange={setChecked}>Zahrnout dopravu</DropdownMenuCheckboxItem><DropdownMenuItem disabled>Exportovat nabídky</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive"><Trash2 aria-hidden="true" />Odstranit</DropdownMenuItem></DropdownMenuContent></DropdownMenu><Button variant="outline" onClick={() => setOpen(true)}>Otevřít dialog</Button><Button asChild variant="ghost"><Link href="/dev/dialogs">Všechny dialogy</Link></Button></div></section>
        <AppDialog open={open} onOpenChange={setOpen} title="Nastavení projektu" description="Stejné tokeny a komponenty jako ve zbytku aplikace." contentProps={{className: dark ? "dark" : undefined}}><AppDialogBody><Label htmlFor="dialog-name" className="mb-2">Název</Label><Input id="dialog-name" defaultValue="Nákup kabelů" /></AppDialogBody><AppDialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Zrušit</Button><Button onClick={() => setOpen(false)}>Uložit změny</Button></AppDialogFooter></AppDialog>
      </div>
    </main>
  </div>;
}
