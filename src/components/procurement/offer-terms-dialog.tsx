"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/app-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/uploads";
import type { ProcurementCatalog } from "@/server/procurement/catalog";
import type { ChargeInput, OfferTermsPayload } from "@/server/procurement/offer-terms";

type Offer = ProcurementCatalog["offers"][number];
const EMPTY: OfferTermsPayload = { deliveryFee: { state: "unknown" }, freeDeliveryFrom: { state: "unknown" }, orderFee: { state: "unknown" }, minimumOrderValue: { state: "unknown" }, lines: {} };
const CHARGES = [
  ["deliveryFee", "Doprava", "Žádná doprava se neúčtuje"],
  ["freeDeliveryFrom", "Doprava zdarma od hodnoty zboží", "Žádná hranice"],
  ["orderFee", "Poplatek za objednávku", "Žádný poplatek"],
  ["minimumOrderValue", "Minimální hodnota objednávky", "Žádné minimum"],
] as const;

/** "100=9.50; 500=9" ⇄ quantity breaks. */
const discountsText = (d: { fromQuantity: string; unitPrice: string }[]) => d.map((x) => `${x.fromQuantity}=${x.unitPrice}`).join("; ");
function parseDiscounts(text: string) {
  const parts = text.split(";").map((p) => p.trim()).filter(Boolean);
  const result = parts.map((p) => p.split("=").map((x) => x.trim().replace(",", ".")));
  if (result.some((r) => r.length !== 2 || !/^\d+(\.\d+)?$/.test(r[0]) || !/^\d+(\.\d+)?$/.test(r[1]))) return null;
  return result.map(([fromQuantity, unitPrice]) => ({ fromQuantity, unitPrice }));
}

function ChargeField({ id, label, noneLabel, value, onChange }: { id: string; label: string; noneLabel: string; value: ChargeInput; onChange: (v: ChargeInput) => void }) {
  const known = value.state === "known" ? value : null;
  return (
    <fieldset className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_7.5rem_7rem_5.5rem] sm:items-end">
      <div className="space-y-1">
        <Label htmlFor={`${id}-state`}>{label}</Label>
        <Select value={value.state} onValueChange={(s) => onChange(s === "known" ? { state: "known", amount: "", vat: "excl", vatRate: null } : { state: s as "unknown" | "none" })}>
          <SelectTrigger id={`${id}-state`} className="h-10 w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="unknown">Neznámé (v nabídce neuvedeno)</SelectItem>
            <SelectItem value="none">{noneLabel}</SelectItem>
            <SelectItem value="known">Částka</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {known && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`${id}-amount`}>Částka</Label>
            <Input id={`${id}-amount`} inputMode="decimal" className="h-10" value={known.amount} onChange={(e) => onChange({ ...known, amount: e.target.value.replace(",", ".") })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-vat`}>DPH</Label>
            <Select value={known.vat} onValueChange={(vat) => onChange({ ...known, vat: vat as "excl" | "incl" })}>
              <SelectTrigger id={`${id}-vat`} className="h-10 w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="excl">bez DPH</SelectItem><SelectItem value="incl">s DPH</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-rate`}>Sazba %</Label>
            <Input id={`${id}-rate`} inputMode="decimal" className="h-10" placeholder="?" value={known.vatRate ?? ""} onChange={(e) => onChange({ ...known, vatRate: e.target.value.trim() ? e.target.value.replace(",", ".") : null })} />
          </div>
        </>
      )}
    </fieldset>
  );
}

export function OfferTermsDialog({ projectId, offer, open, onOpenChange, onSaved }: { projectId: string; offer: Offer; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void }) {
  const [terms, setTerms] = useState<OfferTermsPayload>(offer.terms?.terms ?? EMPTY);
  const [discounts, setDiscounts] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(offer.terms?.terms.lines ?? {}).map(([k, v]) => [k, discountsText(v.discounts)])));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const lines: OfferTermsPayload["lines"] = {};
    for (const line of offer.lines) {
      const available = terms.lines[line.sourceRowId]?.availableQuantity ?? null;
      const parsed = parseDiscounts(discounts[line.sourceRowId] ?? "");
      if (!parsed) return setError(`Množstevní slevy u „${line.description}“ zapište jako množství=cena; např. 100=9,50; 500=9.`);
      if (available || parsed.length) lines[line.sourceRowId] = { availableQuantity: available, discounts: parsed };
    }
    if (!note.trim()) return setError("Uveďte, odkud podmínky pocházejí (např. strana nabídky, e-mail).");
    setSaving(true);
    setError(null);
    try {
      await api.send(`/api/projects/${projectId}/offer-terms`, "POST", { documentVersionId: offer.versionId, expectedTermsId: offer.terms?.id ?? null, note, terms: { ...terms, lines } });
      toast("Obchodní podmínky uloženy");
      onSaved();
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} size="large" loading={saving} onSubmit={save}
      title={`Obchodní podmínky – ${offer.supplierName}`}
      description="Doprava, poplatky a minimum se z dokumentu neextrahují. Zadejte je podle nabídky. Co nabídka neuvádí, nechte jako neznámé: nikdy se nepočítá jako nula."
      actions={<><Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Zrušit</Button><Button type="submit" disabled={saving}>{saving ? "Ukládám…" : "Uložit podmínky"}</Button></>}>
      <div className="space-y-3">
        {CHARGES.map(([key, label, none]) => (
          <ChargeField key={key} id={`terms-${key}`} label={label} noneLabel={none} value={terms[key]} onChange={(v) => setTerms({ ...terms, [key]: v })} />
        ))}
        {offer.lines.length > 0 && (
          <details className="rounded-lg border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Dostupnost a množstevní slevy po řádcích</summary>
            <div className="max-h-72 divide-y overflow-y-auto">
              {offer.lines.map((line) => (
                <div key={line.sourceRowId} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_8rem_12rem] sm:items-end">
                  <p className="text-sm wrap-anywhere">{line.description}</p>
                  <div className="space-y-1">
                    <Label htmlFor={`avail-${line.sourceRowId}`}>Dostupné množství</Label>
                    <Input id={`avail-${line.sourceRowId}`} inputMode="decimal" className="h-9" placeholder="neznámé" value={terms.lines[line.sourceRowId]?.availableQuantity ?? ""}
                      onChange={(e) => setTerms({ ...terms, lines: { ...terms.lines, [line.sourceRowId]: { discounts: terms.lines[line.sourceRowId]?.discounts ?? [], availableQuantity: e.target.value.trim() ? e.target.value.replace(",", ".") : null } } })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`disc-${line.sourceRowId}`}>Slevy (množství=cena)</Label>
                    <Input id={`disc-${line.sourceRowId}`} className="h-9" placeholder="100=9,50; 500=9" value={discounts[line.sourceRowId] ?? ""} onChange={(e) => setDiscounts({ ...discounts, [line.sourceRowId]: e.target.value })} />
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="space-y-1">
          <Label htmlFor="terms-note">Zdroj podmínek</Label>
          <Textarea id="terms-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Např. nabídka str. 2, odstavec Dodací podmínky" aria-invalid={!!error && !note.trim()} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {offer.terms && <p className="text-xs text-muted-foreground">Naposledy zadal {offer.terms.actor}: {offer.terms.note}</p>}
      </div>
    </FormDialog>
  );
}
