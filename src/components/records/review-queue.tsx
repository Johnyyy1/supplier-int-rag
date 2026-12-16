"use client";

import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleDashed, History, PencilLine, Quote, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Status } from "@/components/status";
import { AppDialog, AppDialogBody, AppDialogFooter } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/section-header";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatLocator } from "@/lib/format";
import { inferredAssumptions, type ReviewedField, type ReviewedRecord } from "@/lib/review";
import { formatDecimal } from "./extraction-ui";
import { api, type DocumentDetail, type FieldEvidence } from "@/lib/uploads";
import { BASE_UNITS, CURRENCIES } from "@/server/pipeline/units";

/** Field names as the reviewer sees them (review fields are camelCase, evidence keys snake_case). */
const LABEL: Record<string, string> = {
  description: "Popis", manufacturer: "Výrobce", mpn: "Obj. číslo výrobce", supplierCode: "Kód dodavatele", ean: "EAN",
  quantity: "Množství", unit: "Jednotka", packageSize: "Velikost balení", packageUnit: "Jednotka balení",
  unitPrice: "Cena", priceBasisQuantity: "Cena za počet jednotek", priceBasisUnit: "Cenová jednotka", totalPrice: "Celkem",
  currency: "Měna", vatRate: "Sazba DPH", priceIncludesVat: "Cena s DPH", minimumOrderQuantity: "Minimální odběr",
  deliveryTimeText: "Dodání", deliveryDays: "Dodání (dny)",
  supplierNameText: "Dodavatel v dokumentu", offerDate: "Datum nabídky", validUntil: "Platnost do",
  pricesIncludeVat: "DPH v cenách", paymentTerms: "Platební podmínky", deliveryTerms: "Dodací podmínky",
};
const EVIDENCE: Record<string, string> = {
  supplierCode: "supplier_code", packageSize: "package_size", packageUnit: "package_size", unitPrice: "unit_price",
  priceBasisQuantity: "price_unit", priceBasisUnit: "price_unit", totalPrice: "total_price", vatRate: "vat",
  priceIncludesVat: "price_includes_vat", minimumOrderQuantity: "moq", deliveryTimeText: "delivery_time", deliveryDays: "delivery_time",
  supplierNameText: "supplier_name", offerDate: "offer_date", validUntil: "valid_until", pricesIncludeVat: "prices_vat",
  paymentTerms: "payment_terms", deliveryTerms: "delivery_terms",
};
const KIND: Record<string, string> = { extracted: "z dokumentu", derived: "vypočteno", inferred: "odvozeno z kontextu", manual: "ruční hodnota", missing: "v dokumentu chybí" };
const ACTION: Record<string, string> = { correct: "opravil(a)", approve: "potvrdil(a)" };
const dateTime = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Prague" });

const CHOICES: Record<string, { value: string; label: string }[]> = {
  ...Object.fromEntries(["unit", "packageUnit", "priceBasisUnit"].map((f) => [f, BASE_UNITS.map((u) => ({ value: u, label: u }))])),
  currency: CURRENCIES.map((c) => ({ value: c, label: c })),
  ...Object.fromEntries(["priceIncludesVat", "pricesIncludeVat"].map((f) => [f, [{ value: "excl", label: "Bez DPH" }, { value: "incl", label: "Včetně DPH" }]])),
};
const NUMERIC = new Set(["quantity", "packageSize", "unitPrice", "priceBasisQuantity", "totalPrice", "vatRate", "minimumOrderQuantity", "deliveryDays"]);
const NONE = "__none";

/** The control that fits the field, so reviewers pick valid values instead of typing codes. */
function ValueInput({ field, value, onChange }: { field: string; value: string; onChange: (value: string) => void }) {
  const id = `review-${field}`;
  const choices = CHOICES[field];
  if (choices)
    return (
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)}>
        <SelectTrigger id={id} className="h-10 w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>V dokumentu chybí</SelectItem>
          {choices.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
        </SelectContent>
      </Select>
    );
  if (field === "offerDate" || field === "validUntil") return <Input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} className="h-10" />;
  return <Input id={id} autoFocus value={value} inputMode={NUMERIC.has(field) ? "decimal" : undefined} onChange={(e) => onChange(e.target.value)} className="h-10" />;
}

function FieldState({ field }: { field: ReviewedField }) {
  if (field.state === "changed") return <Status icon={RefreshCw} tone="warning">Změněno novým zpracováním</Status>;
  if (field.approved) return <Status icon={CircleCheck} tone="success">{field.carried ? "Schváleno dříve, zdroj beze změny" : "Schváleno"}</Status>;
  if (field.state === "corrected") return <Status icon={PencilLine} tone="info">Opraveno, čeká na potvrzení</Status>;
  if (field.state === "missing") return <Status icon={CircleDashed} tone="neutral">Chybí</Status>;
  return <Status icon={CircleDashed} tone="warning">Návrh</Status>;
}

/** What an inferred value means, in the reviewer's words. */
function assumptionText(evidence: string, value: string) {
  const shown = value.replace(/^(\d+(?:\.\d+)?)(?= )/, (n) => formatDecimal(n));
  if (evidence === "price_unit") return `Cena je za ${shown} (dokument neuvádí cenovou jednotku, převzata měrná jednotka řádku)`;
  if (evidence === "price_includes_vat") return `Ceny ${value === "incl" ? "včetně" : "bez"} DPH (převzato z prohlášení v dokumentu, ne z řádku)`;
  if (evidence === "currency") return `Měna ${value} (odvozena ze shodné měny všech položek)`;
  return `${LABEL[evidence] ?? evidence}: ${shown}`;
}

function recordSummary(record: ReviewedRecord) {
  if (record.approved) return <Status icon={CircleCheck} tone="success">Schváleno</Status>;
  if (record.changed.length) return <Status icon={RefreshCw} tone="warning">Změna zdroje: {record.changed.map((f) => LABEL[f] ?? f).join(", ")}</Status>;
  if (record.blockers.length) return <Status icon={CircleAlert} tone="danger">Nutná oprava: {record.blockers.map((f) => LABEL[f] ?? f).join(", ")}</Status>;
  return <Status icon={CircleDashed} tone="warning">Čeká na kontrolu</Status>;
}

/**
 * Human review of one document's current extraction run. Every action is an
 * append-only event; approvals made against unchanged source evidence carry
 * over to later runs, changed values come back here for a new decision.
 */
export function ReviewQueue({ id, data, reload }: { id: string; data: DocumentDetail; reload: () => void }) {
  const [target, setTarget] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ field: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const { reviewed, reviewHistory, reviewRevision, version, offer, items } = data;
  const record = reviewed.find((r) => r.target === target);
  const locked = ["uploaded", "queued", "parsing", "extracting"].includes(version.status) || !version.currentRunId;
  const approvedCount = reviewed.filter((r) => r.approved).length;
  const bulkCount = reviewed.filter((r) => r.bulkEligible && !r.approved).length;
  const shown = reviewed.filter((r) => !onlyOpen || !r.approved);
  const assumptions = inferredAssumptions(reviewed);
  const machineFor = (r: ReviewedRecord) => (r.target === "offer" ? offer : items.find((i) => i.sourceRowId === r.target));
  const title = (r: ReviewedRecord) => (r.target === "offer" ? "Údaje nabídky" : r.fields.description?.value ?? `Řádek ${r.target}`);

  const position = shown.findIndex(r => r.target === target);
  function move(offset: number) {
    const next = shown[position + offset];
    if (!next || busy || edit) return;
    setTarget(next.target);
    setError("");
  }

  async function submit(action: "correct" | "approve" | "approve_record" | "bulk" | "confirm_assumption", r?: ReviewedRecord, field?: string, value?: string | null) {
    setBusy(true);
    setError("");
    try {
      await api.review(id, { runId: version.currentRunId!, revision: reviewRevision, target: r?.target ?? "offer", action, field, value });
      setEdit(null);
      if (action === "bulk" || action === "approve_record") setTarget(null);
      toast(action === "bulk" ? "Způsobilé záznamy schváleny" : action === "confirm_assumption" ? "Předpoklad potvrzen" : "Kontrola uložena");
      reload();
    } catch (e) {
      setError((e as Error).message);
      // 409 means someone else reviewed meanwhile: show their state before the next attempt.
      reload();
    } finally {
      setBusy(false);
    }
  }

  if (!reviewed.length) return null;
  return (
    <section id="review" aria-labelledby="review-heading" className="card scroll-mt-20 overflow-hidden">
      <SectionHeader
        as="h2"
        id="review-heading"
        title="Kontrola extrakce"
        meta={
          <span aria-live="polite" className="tabular flex items-center gap-2.5">
            {approvedCount} z {reviewed.length} záznamů schváleno
            <progress aria-label="Průběh kontroly" max={reviewed.length} value={approvedCount} className="meter w-24" />
          </span>
        }
      >
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" aria-pressed={onlyOpen} onClick={() => setOnlyOpen((v) => !v)}>
            {onlyOpen ? "Zobrazit i schválené" : "Jen neschválené"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy || locked || !bulkCount} onClick={() => submit("bulk")}>
            Schválit bez nálezů ({bulkCount})
          </Button>
        </div>
      </SectionHeader>
      <p className="border-t px-4 pt-3 pb-1 text-table text-muted-foreground sm:px-5">
        Hromadně se schvalují jen záznamy bez nálezů, s hodnotami přímo z dokumentu nebo s potvrzenými předpoklady. Po novém zpracování
        zůstává schválení platné jen u hodnot, jejichž zdroj se nezměnil.
      </p>
      {assumptions.length > 0 && (
        <div className="mx-4 mt-3 rounded-xl bg-warning-subtle p-3 sm:mx-5">
          <h3 className="text-sm font-medium">Odvozené předpoklady ke schválení</h3>
          <p className="mt-0.5 text-table text-muted-foreground">
            Tyto hodnoty dokument u řádků přímo neuvádí. Ovlivňují cenu, proto se hromadně neschvalují, dokud je výslovně nepotvrdíte.
          </p>
          <ul className="mt-2 divide-y divide-hairline-strong">
            {assumptions.map((a) => (
              <li key={`${a.evidence}:${a.value}`} className="grid gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <p className="text-sm wrap-anywhere">
                  {assumptionText(a.evidence, a.value)}
                  <span className="tabular block text-table text-muted-foreground">
                    {a.targets.includes("offer") ? "Údaje nabídky" : `${a.targets.length} ${a.targets.length === 1 ? "řádek" : a.targets.length < 5 ? "řádky" : "řádků"}`}
                  </span>
                </p>
                <Button size="sm" variant="outline" disabled={busy || locked} onClick={() => submit("confirm_assumption", undefined, a.fields[0], a.value)}>
                  Potvrdit předpoklad<span className="sr-only">: {assumptionText(a.evidence, a.value)}</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && !record && <p role="alert" className="px-4 pt-2 text-sm text-destructive sm:px-5">{error}</p>}
      {shown.length === 0 ? (
        <p className="materialize flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground sm:px-5"><CircleCheck className="size-4 text-success" aria-hidden="true" />Všechny záznamy jsou schválené.</p>
      ) : (
        <ul className="mt-3 divide-y border-t">
          {shown.map((r) => (
            <li key={r.target} className="row grid gap-x-4 gap-y-2 px-4 py-3 hover:bg-hover/50 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5">
              <div className="min-w-0">
                <p className="text-sm font-medium wrap-anywhere">{title(r)}</p>
                <div className="mt-0.5">{recordSummary(r)}</div>
              </div>
              <Button size="sm" variant="outline" className="justify-self-start" disabled={locked} onClick={() => { setTarget(r.target); setEdit(null); setError(""); }}>
                Zkontrolovat<span className="sr-only">: {title(r)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {reviewHistory.length > 0 && (
        <details className="group border-t">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium hover:bg-hover/50 sm:px-5 [&::-webkit-details-marker]:hidden">
            <History className="size-4 text-muted-foreground" aria-hidden="true" /> Historie kontroly <span className="tabular font-normal text-muted-foreground">({reviewHistory.length})</span>
            <ChevronRight className="ms-auto size-4 text-muted-foreground transition-transform duration-(--dur-hover) group-open:rotate-90" aria-hidden="true" />
          </summary>
          <ol className="max-h-72 divide-y overflow-y-auto border-t px-4 text-table sm:px-5 [&>li]:py-2">
            {[...reviewHistory].reverse().slice(0, 100).map((e) => (
              <li key={e.id} className="wrap-anywhere">
                <span className="tabular text-muted-foreground">{dateTime.format(new Date(e.createdAt))}</span> · {e.actor} {ACTION[e.action] ?? e.action}{" "}
                {LABEL[e.field] ?? e.field}
                {e.action === "correct" && <> na „{e.value ?? "chybí"}“</>}
                {e.target !== "offer" && <span className="text-muted-foreground"> · řádek {e.target}</span>}
                {e.runId !== version.currentRunId && <span className="text-muted-foreground"> · předchozí zpracování</span>}
              </li>
            ))}
          </ol>
        </details>
      )}

      <AppDialog
        open={!!record}
        onOpenChange={(open) => { if (!open) { setTarget(null); setEdit(null); setError(""); } }}
        title={record ? title(record) : "Kontrola"}
        description="Porovnejte hodnoty s citací z dokumentu. Potvrzení prázdného pole znamená, že údaj v dokumentu opravdu chybí."
        size="large"
        loading={busy}
      >
        {record && (
          <>
            <AppDialogBody>
              {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
              {position >= 0 && <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b bg-popover py-2">
                <Button size="sm" variant="ghost" disabled={busy || !!edit || position === 0} onClick={() => move(-1)}><ChevronLeft aria-hidden="true" />Předchozí</Button>
                <span role="status" className="tabular text-table text-muted-foreground">{position + 1} z {shown.length}</span>
                <Button size="sm" variant="ghost" disabled={busy || !!edit || position === shown.length - 1} onClick={() => move(1)}>Další<ChevronRight aria-hidden="true" /></Button>
              </div>}
              <dl className="divide-y">
                {Object.entries(record.fields).map(([field, f]) => {
                  const evidence = (machineFor(record)?.evidence as Record<string, FieldEvidence> | undefined)?.[EVIDENCE[field] ?? field];
                  const blocking = record.blockers.includes(field);
                  return (
                    <div key={field} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <div className="min-w-0">
                        <dt className="text-table text-muted-foreground">
                          {LABEL[field] ?? field}
                          {blocking && <span className="ml-1.5 font-medium text-destructive">· nutné opravit</span>}
                        </dt>
                        <dd className="mt-0.5 space-y-1">
                          <p className="tabular text-sm font-medium wrap-anywhere">{f.value ?? <span className="text-muted-foreground">Neuvedeno</span>}</p>
                          <FieldState field={f} />
                          <p className="text-xs text-muted-foreground wrap-anywhere">
                            {KIND[f.kind] ?? f.kind}
                            {f.machine !== f.value && ` · extrakce: ${f.machine ?? "chybí"}`}
                            {f.actor && f.reviewedAt && ` · ${f.actor}, ${dateTime.format(new Date(f.reviewedAt))}`}
                          </p>
                          {evidence && (evidence.original || evidence.locator || evidence.note) && (
                            <p className="flex gap-2 rounded-e-lg border-s-2 border-primary/50 bg-hover/60 px-3 py-2 text-table wrap-anywhere">
                              <Quote className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span>{evidence.original ? <q>{evidence.original}</q> : "Bez původního textu"}
                              <span className="text-muted-foreground"> · {evidence.locator ? formatLocator(evidence.locator) : evidence.note}</span></span>
                            </p>
                          )}
                        </dd>
                      </div>
                      <div className="flex items-start gap-1">
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit({ field, value: f.value ?? "" })}>
                          Upravit<span className="sr-only"> {LABEL[field]}</span>
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy || f.approved || blocking} onClick={() => submit("approve", record, field)}>
                          Potvrdit<span className="sr-only"> {LABEL[field]}</span>
                        </Button>
                      </div>
                      {edit?.field === field && (
                        <form
                          className="materialize flex flex-wrap items-end gap-2 rounded-xl bg-hover/60 p-3 sm:col-span-2"
                          onSubmit={(e) => { e.preventDefault(); submit("correct", record, field, edit.value.trim() || null); }}
                        >
                          <div className="min-w-48 flex-1 space-y-1">
                            <Label htmlFor={`review-${field}`}>Nová hodnota: {LABEL[field]?.toLowerCase()} {!CHOICES[field] && "(prázdné = chybí)"}</Label>
                            <ValueInput field={field} value={edit.value} onChange={(value) => setEdit({ field, value })} />
                          </div>
                          <Button type="button" variant="ghost" onClick={() => setEdit(null)}>Zrušit</Button>
                          <Button type="submit" disabled={busy}>Uložit opravu</Button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </dl>
            </AppDialogBody>
            <AppDialogFooter>
              <Button variant="ghost" disabled={busy} onClick={() => setTarget(null)}>Zavřít</Button>
              <Button disabled={busy || record.approved || record.blockers.length > 0} onClick={() => submit("approve_record", record)}>
                {record.approved ? "Záznam je schválený" : record.blockers.length ? "Nejdřív opravte označená pole" : "Schválit celý záznam"}
              </Button>
            </AppDialogFooter>
          </>
        )}
      </AppDialog>
    </section>
  );
}
