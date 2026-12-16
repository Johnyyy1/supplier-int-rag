"use client";

import { AlertTriangle, Archive, MessagesSquare, ArchiveRestore, ArrowLeft, Calculator, CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleSlash, Copy, Download, FolderSearch, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SectionNav } from "@/components/section-nav";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { formatDecimal } from "@/components/records/extraction-ui";
import { StateMessage } from "@/components/state-message";
import { Status } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TYPE_LABEL, type TermType } from "@/lib/commercial/terms";
import { formatDate } from "@/lib/format";
import type { Amount, ComparisonResult, EngineInput, LineOption, RequestPayload, ScenarioResult } from "@/lib/procurement/terms";
import { api, useApi } from "@/lib/uploads";
import type { ProcurementCatalog } from "@/server/procurement/catalog";
import { BASE_UNITS, CURRENCIES } from "@/server/pipeline/units";

interface RequestDetail {
  request: { id: string; projectId: string; name: string; status: "draft" | "ready" | "archived"; currentVersion: number };
  current: { id: string; version: number; name: string; description: string; payload: RequestPayload };
  history: { id: string; version: number; createdBy: string; createdAt: string }[];
  comparisons: { id: string; requestVersionId: string; status: string | null; verification: string | null; createdAt: string; createdBy: string }[];
}
interface ComparisonDetail {
  comparison: { id: string; inputHash: string; createdAt: string; createdBy: string; input: EngineInput; result: ComparisonResult; diagnostics: Record<string, unknown> };
  freshness: { requestChanged: boolean; dataChanged: boolean; dateChanged: boolean };
}

const NONE = "__none";
const STATUS = {
  optimal: { icon: CircleCheck, tone: "success", label: "Optimální" },
  feasible_not_proven_optimal: { icon: CircleDashed, tone: "warning", label: "Přípustné, optimalita neprokázána" },
  infeasible: { icon: CircleSlash, tone: "danger", label: "Neproveditelné" },
  insufficient_information: { icon: CircleHelp, tone: "warning", label: "Chybí údaje" },
  timeout: { icon: CircleAlert, tone: "warning", label: "Vypršel limit" },
} as const;
const CATEGORY = {
  complete: { tone: "success", label: "Úplná" },
  complete_unknown_terms: { tone: "warning", label: "Úplná, neznámé podmínky" },
  partial: { tone: "warning", label: "Částečná" },
  below_minimum: { tone: "danger", label: "Pod minimem" },
  ineligible: { tone: "neutral", label: "Nezpůsobilá" },
} as const;

const money = (value: string | null | undefined, currency: string) => (value == null ? "—" : `${formatDecimal(value, 2)} ${currency}`);
const amount = (a: Amount, currency: string) => (a.state === "known" ? money(a.value, currency) : "neznámé");
const th = "px-3 py-2 text-left font-medium whitespace-nowrap";
const td = "px-3 py-2 align-top";

export function RequestWorkspace({ id }: { id: string }) {
  const router = useRouter();
  const { data, error, loading, reload } = useApi<RequestDetail>(`/api/procurement/requests/${id}`);
  const { data: catalog } = useApi<ProcurementCatalog>(data ? `/api/projects/${data.request.projectId}/procurement` : null);
  const [draft, setDraft] = useState<{ name: string; description: string; payload: RequestPayload } | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Reset the form whenever a new version is loaded (state adjusted during render, not in an effect).
  const [draftFor, setDraftFor] = useState<string | null>(null);
  if (data && draftFor !== data.current.id) {
    setDraftFor(data.current.id);
    setDraft({ name: data.current.name, description: data.current.description, payload: data.current.payload });
  }

  const comparisonId = selected ?? data?.comparisons[0]?.id ?? null;
  const comparison = useApi<ComparisonDetail>(comparisonId ? `/api/procurement/comparisons/${comparisonId}` : null);

  if (loading) return <div className="p-4 md:p-6" role="status">Načítám požadavek…</div>;
  if (!data || !draft)
    return (
      <StateMessage icon={FolderSearch} title={error?.status === 404 ? "Požadavek jsme nenašli" : "Požadavek se nepodařilo načíst"} description={error?.message ?? ""} className="min-h-[60dvh] justify-center">
        <Button asChild><Link href="/projects">Zobrazit projekty</Link></Button>
      </StateMessage>
    );

  const showBuilder = editing || !data.comparisons.length;
  const displayed = comparison.data?.comparison.id === comparisonId ? comparison.data : null;
  const archived = data.request.status === "archived";
  const dirty = JSON.stringify(draft) !== JSON.stringify({ name: data.current.name, description: data.current.description, payload: data.current.payload });

  async function run<T>(label: string, fn: () => Promise<T>) {
    setBusy(label);
    setErrorText(null);
    try {
      return await fn();
    } catch (e) {
      setErrorText((e as Error).message);
      return undefined;
    } finally {
      setBusy(null);
    }
  }
  const save = (status?: "draft" | "ready") => run("save", async () => {
    const r = await api.send<{ version: number }>(`/api/procurement/requests/${id}`, "PUT", { expectedVersion: data.request.currentVersion, ...draft, ...(status ? { status } : {}) });
    toast(`Uložena verze ${r.version}`);
    reload();
    return r.version;
  });
  const compare = () => run("compare", async () => {
    let expectedVersion = data.request.currentVersion;
    if (dirty) {
      const r = await api.send<{ version: number }>(`/api/procurement/requests/${id}`, "PUT", { expectedVersion, ...draft });
      expectedVersion = r.version;
    }
    const r = await api.send<{ id: string; reused: boolean }>(`/api/procurement/requests/${id}`, "POST", { action: "compare", expectedVersion });
    toast(r.reused ? "Vstupy se nezměnily, zobrazuji uložené porovnání" : "Porovnání spočítáno");
    setEditing(false);
    setSelected(r.id);
    reload();
  });
  const action = (name: "duplicate" | "archive" | "restore") => run(name, async () => {
    const r = await api.send<{ id?: string }>(`/api/procurement/requests/${id}`, "POST", { action: name });
    if (name === "duplicate" && r.id) router.push(`/procurement/${r.id}`);
    else reload();
  });

  return (
    <div className="purchase max-w-6xl space-y-6 p-4 md:p-6">
      <header className="space-y-3">
        <Link href={`/projects/${data.request.projectId}`} className="inline-flex items-center gap-1 text-table text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden="true" />{catalog?.project.name ?? "Projekt"}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl leading-tight font-medium tracking-[-0.01em] wrap-anywhere">{data.current.name}</h1>
            <p className="tabular mt-1 text-table text-muted-foreground">
              Verze {data.current.version} · {data.request.status === "ready" ? "připravený" : archived ? "archivovaný" : "rozpracovaný"} · {data.history.length} verzí
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><Link href={`/copilot?request=${id}${comparisonId ? `&comparison=${comparisonId}` : ""}`}><MessagesSquare aria-hidden="true" />Zeptat se Copilota</Link></Button>
            <Button variant="outline" onClick={() => action("duplicate")} disabled={!!busy}><Copy aria-hidden="true" />Duplikovat</Button>
            {archived
              ? <Button variant="outline" onClick={() => action("restore")} disabled={!!busy}><ArchiveRestore aria-hidden="true" />Obnovit</Button>
              : <Button variant="outline" onClick={() => action("archive")} disabled={!!busy}><Archive aria-hidden="true" />Archivovat</Button>}
          </div>
        </div>
      </header>

      {displayed && (
        <SectionNav label="Nákupní požadavek" links={[
          ["comparison-heading", "Výsledky a historie"], ["scenarios-heading", "Scénáře"],
          ["matrix-heading", "Ceny produktů"], ["suppliers-heading", "Dodavatelé"],
          ...(displayed.comparison.result.scenarios.length ? [["allocation-heading", "Rozpis nákupu"] as [string, string]] : []),
        ]} />
      )}
      {data.comparisons.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="tabular text-sm text-muted-foreground">
            Zadání · počet položek: {draft.payload.lines.length} · {draft.payload.currency} · {draft.payload.priceBasis === "net" ? "bez DPH" : "s DPH"}
          </span>
          <Button variant="outline" aria-expanded={showBuilder} aria-controls="request-editor" onClick={() => setEditing(!editing)}>
            {showBuilder ? "Skrýt zadání" : archived ? "Zobrazit zadání" : "Upravit zadání"}
          </Button>
        </div>
      )}
      <div id="request-editor" hidden={!showBuilder}>
        <RequestBuilder draft={draft} setDraft={setDraft} catalog={catalog} disabled={archived} />
      </div>

      {errorText && <p role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{errorText}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {showBuilder && <Button variant="outline" onClick={() => save()} disabled={archived || !dirty || !!busy}><Save aria-hidden="true" />{busy === "save" ? "Ukládám…" : "Uložit verzi"}</Button>}
        {showBuilder && data.request.status === "draft" && <Button variant="outline" onClick={() => save("ready")} disabled={archived || !!busy}>Označit jako připravený</Button>}
        <Button onClick={compare} disabled={archived || !draft.payload.lines.length || !!busy}><Calculator aria-hidden="true" />{busy === "compare" ? "Počítám…" : dirty ? "Uložit a porovnat" : "Porovnat nabídky"}</Button>
        {dirty && <span className="text-table text-muted-foreground">Neuložené změny{comparisonId && " · výsledky a export vycházejí z uložené verze"}</span>}
      </div>

      {data.comparisons.length > 0 && (
        <section aria-labelledby="comparison-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-6">
            <h2 id="comparison-heading" className="text-lg font-medium">Porovnání</h2>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="comparison-pick">Uložená porovnání</Label>
                <Select value={comparisonId ?? undefined} onValueChange={setSelected}>
                  <SelectTrigger id="comparison-pick" className="h-9 w-full sm:w-72"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {data.comparisons.map((c) => {
                      const v = data.history.find((h) => h.id === c.requestVersionId)?.version;
                      return <SelectItem key={c.id} value={c.id}>{new Date(c.createdAt).toLocaleString("cs-CZ")} · verze {v ?? "?"}</SelectItem>;
                    })}
                  </SelectContent>
                </Select>
              </div>
              {comparisonId && <Button variant="outline" asChild><a href={`/api/procurement/comparisons/${comparisonId}/export`} download><Download aria-hidden="true" />Export XLSX</a></Button>}
            </div>
          </div>
          {displayed ? <ComparisonView key={comparisonId} detail={displayed} /> : <p role="status" className="text-sm text-muted-foreground">{comparison.error?.message ?? "Načítám porovnání…"}</p>}
        </section>
      )}
    </div>
  );
}

// --- builder -------------------------------------------------------------------

type Draft = { name: string; description: string; payload: RequestPayload };
function RequestBuilder({ draft, setDraft, catalog, disabled }: { draft: Draft; setDraft: (d: Draft) => void; catalog: ProcurementCatalog | undefined | null; disabled: boolean }) {
  const [query, setQuery] = useState("");
  const p = draft.payload;
  const set = (payload: Partial<RequestPayload>) => setDraft({ ...draft, payload: { ...p, ...payload } });
  const setLine = (index: number, patch: Partial<RequestPayload["lines"][number]>) => set({ lines: p.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) });
  const products = useMemo(() => new Map((catalog?.products ?? []).map((x) => [x.id, x])), [catalog]);
  const suppliers = catalog?.suppliers ?? [];
  const results = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("cs");
    if (!q) return [];
    return (catalog?.products ?? []).filter((x) => !p.lines.some((l) => l.productId === x.id) && [x.name, x.manufacturer, x.mpn].some((v) => v?.toLocaleLowerCase("cs").includes(q))).slice(0, 8);
  }, [query, catalog, p.lines]);
  const toggle = (key: "preferredSupplierIds" | "excludedSupplierIds", supplierId: string, on: boolean) => {
    const other = key === "preferredSupplierIds" ? "excludedSupplierIds" : "preferredSupplierIds";
    set({ [key]: on ? [...p[key], supplierId] : p[key].filter((x) => x !== supplierId), [other]: p[other].filter((x) => x !== supplierId) });
  };

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-5">
      <legend className="sr-only">Nákupní požadavek</legend>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <div className="space-y-1">
          <Label htmlFor="req-name">Název</Label>
          <Input id="req-name" className="h-10" value={draft.name} maxLength={200} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="req-description">Popis</Label>
          <Textarea id="req-description" rows={1} value={draft.description} maxLength={5000} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        </div>
      </div>

      <section aria-labelledby="lines-heading" className="relative rounded-xl border bg-card">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b px-4 py-3">
          <h2 id="lines-heading" className="text-sm font-medium">Požadované produkty <span className="tabular font-normal text-muted-foreground">({p.lines.length})</span></h2>
          <div className="relative w-full max-w-sm">
            <Label htmlFor="product-search" className="sr-only">Přidat produkt z katalogu</Label>
            <Input id="product-search" type="search" onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} className="h-10" placeholder="Přidat produkt: název, výrobce, kód…" value={query} onChange={(e) => setQuery(e.target.value)}
              aria-controls={query.trim() ? "product-results" : undefined} aria-describedby="product-search-help" autoComplete="off" />
            <p id="product-search-help" className="sr-only">Výsledky se zobrazí pod polem; tabulátorem přejděte na produkt a stiskněte Enter.</p>
            {query.trim() && (
              <ul id="product-results" aria-label="Nalezené produkty" className="absolute z-10 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border bg-popover shadow-lg">
                {results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{catalog ? "Nic nenalezeno." : "Načítám katalog…"}</li>}
                {results.map((x) => (
                  <li key={x.id}>
                    <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                      onClick={() => { set({ lines: [...p.lines, { id: `l${Date.now().toString(36)}`, productId: x.id, description: x.name, quantity: "1", unit: "ks", requiredBy: null, specifications: [], currentSupplierId: null }] }); setQuery(""); document.getElementById("product-search")?.focus(); }}>
                      <span className="block wrap-anywhere">{x.name}</span>
                      <span className="tabular text-xs text-muted-foreground">{[x.manufacturer, x.mpn].filter(Boolean).join(" · ")} · {x.suppliers} ověřeně{x.unconfirmedSuppliers ? `, ${x.unconfirmedSuppliers} nepotvrzeně` : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {p.lines.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Přidejte produkty z katalogu projektu. Katalog obsahuje produkty z nabídek po párování.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-table">
              <caption className="sr-only">Řádky požadavku</caption>
              <thead className="bg-muted/50 text-muted-foreground"><tr>
                <th scope="col" className={th}>Produkt</th><th scope="col" className={th}>Množství</th><th scope="col" className={th}>Jednotka</th><th scope="col" className={th}>Termín</th>
                <th scope="col" className={th}>Specifikace</th><th scope="col" className={th}>Současný dodavatel</th><th scope="col" className={th}><span className="sr-only">Odebrat</span></th>
              </tr></thead>
              <tbody className="divide-y">
                {p.lines.map((line, i) => {
                  const product = products.get(line.productId);
                  const label = `${line.description} (řádek ${i + 1})`;
                  return (
                    <tr key={line.id}>
                      <td className={`${td} min-w-56`}>
                        <span className="block wrap-anywhere">{line.description}</span>
                        {product ? (
                          <span className={`tabular text-xs ${product.suppliers ? "text-muted-foreground" : "text-warning"}`}>
                            {product.suppliers === 0 ? "Žádný ověřený dodavatel" : `${product.suppliers} ${product.suppliers === 1 ? "ověřený dodavatel" : "ověření dodavatelé"}`}
                            {product.unconfirmedSuppliers > 0 && ` · ${product.unconfirmedSuppliers} čeká na potvrzení shody`}
                          </span>
                        ) : catalog && <span className="text-xs text-warning">V nabídkách projektu se nevyskytuje</span>}
                      </td>
                      <td data-label="Množství" className={td}><Input aria-label={`Množství – ${label}`} inputMode="decimal" className="h-8 w-24" value={line.quantity} onChange={(e) => setLine(i, { quantity: e.target.value.replace(",", ".").trim() })} /></td>
                      <td data-label="Jednotka" className={td}>
                        <Select value={line.unit} onValueChange={(unit) => setLine(i, { unit: unit as typeof line.unit })}>
                          <SelectTrigger aria-label={`Jednotka – ${label}`} className="h-8 w-20"><SelectValue /></SelectTrigger>
                          <SelectContent>{BASE_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td data-label="Termín dodání" className={td}><Input aria-label={`Termín dodání – ${label}`} type="date" className="h-8 w-36" value={line.requiredBy ?? ""} onChange={(e) => setLine(i, { requiredBy: e.target.value || null })} /></td>
                      <td data-label="Specifikace" className={td}>
                        <Input aria-label={`Specifikace – ${label}`} className="h-8 w-44" placeholder="např. color=white" defaultValue={line.specifications.map((s) => `${s.attribute}=${s.value}`).join("; ")}
                          onBlur={(e) => setLine(i, { specifications: e.target.value.split(";").map((x) => x.split("=").map((y) => y.trim())).filter((x) => x.length === 2 && x[0] && x[1]).map(([attribute, value]) => ({ attribute, value })) })} />
                      </td>
                      <td data-label="Současný dodavatel" className={td}>
                        <Select value={line.currentSupplierId ?? NONE} onValueChange={(v) => setLine(i, { currentSupplierId: v === NONE ? null : v })}>
                          <SelectTrigger aria-label={`Současný dodavatel – ${label}`} className="h-8 w-40"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value={NONE}>Neuveden</SelectItem>{suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className={td}><Button variant="ghost" size="icon-sm" aria-label={`Odebrat ${label}`} onClick={() => set({ lines: p.lines.filter((_, j) => j !== i) })}><Trash2 aria-hidden="true" /></Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <details className="rounded-xl border bg-card" open={p.preferredSupplierIds.length + p.excludedSupplierIds.length > 0 || p.maxSuppliers !== null || undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Omezení a srovnávací základ
          <span className="ms-2 text-table font-normal text-muted-foreground">{p.currency} · {p.priceBasis === "net" ? "bez DPH" : "s DPH"}{p.maxSuppliers !== null && ` · limit dodavatelů: ${p.maxSuppliers}`}</span>
        </summary>
        <div className="grid gap-5 border-t p-4 lg:grid-cols-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="req-currency">Měna porovnání</Label>
              <Select value={p.currency} onValueChange={(currency) => set({ currency: currency as RequestPayload["currency"] })}>
                <SelectTrigger id="req-currency" className="h-9 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="req-basis">Ceny</Label>
              <Select value={p.priceBasis} onValueChange={(priceBasis) => set({ priceBasis: priceBasis as "net" | "gross" })}>
                <SelectTrigger id="req-basis" className="h-9 w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="net">bez DPH</SelectItem><SelectItem value="gross">s DPH</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="req-max">Max. dodavatelů</Label>
              <Input id="req-max" inputMode="numeric" className="h-9" placeholder="bez omezení" value={p.maxSuppliers ?? ""} onChange={(e) => set({ maxSuppliers: e.target.value.trim() ? Number(e.target.value) : null })} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="req-baseline">Úspora proti dodavateli</Label>
            <Select value={p.baselineSupplierId ?? NONE} onValueChange={(v) => set({ baselineSupplierId: v === NONE ? null : v })}>
              <SelectTrigger id="req-baseline" className="h-9 w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NONE}>Nevybrán</SelectItem>{suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {suppliers.length > 0 && (
            <div className="overflow-x-auto lg:col-span-2">
              <table className="w-full text-table">
                <caption className="pb-2 text-left text-sm font-medium">Dodavatelé</caption>
                <thead className="text-muted-foreground"><tr><th scope="col" className={th}>Dodavatel</th><th scope="col" className={th}>Preferovaný</th><th scope="col" className={th}>Vyloučený</th></tr></thead>
                <tbody className="divide-y">
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <th scope="row" className="px-3 py-1.5 text-left font-normal">{s.name}</th>
                      <td className="px-3 py-1.5"><Checkbox aria-label={`Preferovaný: ${s.name}`} checked={p.preferredSupplierIds.includes(s.id)} onCheckedChange={(on) => toggle("preferredSupplierIds", s.id, on === true)} /></td>
                      <td className="px-3 py-1.5"><Checkbox aria-label={`Vyloučený: ${s.name}`} checked={p.excludedSupplierIds.includes(s.id)} onCheckedChange={(on) => toggle("excludedSupplierIds", s.id, on === true)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="space-y-2 lg:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Kurzy měn</h3>
              <Button type="button" size="sm" variant="outline" onClick={() => set({ exchangeRates: [...p.exchangeRates, { from: "EUR", to: p.currency, rate: "", source: "", asOf: "" }] })}><Plus aria-hidden="true" />Přidat kurz</Button>
            </div>
            <p className="text-xs text-muted-foreground">Nabídky v jiné měně se přepočítají jen podle kurzu, který zde uvedete i se zdrojem a datem. Bez kurzu se nesčítají.</p>
            {p.exchangeRates.map((r, i) => {
              const setRate = (patch: Partial<typeof r>) => set({ exchangeRates: p.exchangeRates.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              return (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Select value={r.from} onValueChange={(from) => setRate({ from: from as typeof r.from })}>
                    <SelectTrigger aria-label={`Kurz ${i + 1}: z měny`} className="h-8 w-20"><SelectValue /></SelectTrigger>
                    <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                  <span className="pb-1.5 text-sm">=</span>
                  <Input aria-label={`Kurz ${i + 1}: hodnota`} inputMode="decimal" className="h-8 w-24" value={r.rate} onChange={(e) => setRate({ rate: e.target.value.replace(",", ".").trim() })} />
                  <Select value={r.to} onValueChange={(to) => setRate({ to: to as typeof r.to })}>
                    <SelectTrigger aria-label={`Kurz ${i + 1}: do měny`} className="h-8 w-20"><SelectValue /></SelectTrigger>
                    <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input aria-label={`Kurz ${i + 1}: zdroj`} className="h-8 w-40" placeholder="Zdroj (např. ČNB)" value={r.source} onChange={(e) => setRate({ source: e.target.value })} />
                  <Input aria-label={`Kurz ${i + 1}: datum`} type="date" className="h-8 w-36" value={r.asOf} onChange={(e) => setRate({ asOf: e.target.value })} />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Odebrat kurz ${i + 1}`} onClick={() => set({ exchangeRates: p.exchangeRates.filter((_, j) => j !== i) })}><Trash2 aria-hidden="true" /></Button>
                </div>
              );
            })}
          </div>
          <HistoricalCost value={p.historicalCost} currency={p.currency} onChange={(historicalCost) => set({ historicalCost })} />
        </div>
      </details>
    </fieldset>
  );
}

function HistoricalCost({ value, currency, onChange }: { value: RequestPayload["historicalCost"]; currency: RequestPayload["currency"]; onChange: (v: RequestPayload["historicalCost"]) => void }) {
  if (!value)
    return (
      <div className="lg:col-span-2">
        <Button type="button" size="sm" variant="outline" onClick={() => onChange({ amount: "", currency, priceBasis: "net", source: "", date: "" })}><Plus aria-hidden="true" />Historický náklad</Button>
        <p className="mt-1 text-xs text-muted-foreground">Jen doložená částka (např. minulá faktura); úspora proti ní se jinak nepočítá.</p>
      </div>
    );
  return (
    <div className="flex flex-wrap items-end gap-2 lg:col-span-2">
      <div className="space-y-1"><Label htmlFor="hist-amount">Historický náklad ({value.currency}, {value.priceBasis === "net" ? "bez DPH" : "s DPH"})</Label>
        <Input id="hist-amount" inputMode="decimal" className="h-8 w-32" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value.replace(",", ".").trim() })} /></div>
      <div className="space-y-1"><Label htmlFor="hist-source">Doklad</Label><Input id="hist-source" className="h-8 w-48" value={value.source} onChange={(e) => onChange({ ...value, source: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor="hist-date">Datum</Label><Input id="hist-date" type="date" className="h-8 w-36" value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} /></div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Odebrat historický náklad" onClick={() => onChange(null)}><Trash2 aria-hidden="true" /></Button>
    </div>
  );
}

// --- comparison ----------------------------------------------------------------

function ComparisonView({ detail }: { detail: ComparisonDetail }) {
  const { result, input } = detail.comparison;
  const cur = result.currency;
  const basis = result.priceBasis === "net" ? "bez DPH" : "s DPH";
  const [scenarioId, setScenarioId] = useState(result.summary.recommendedScenarioId ?? result.scenarios[0]?.id);
  const [productFilter, setProductFilter] = useState("");
  const visibleLines = result.lines.filter(line => line.description.toLocaleLowerCase("cs").includes(productFilter.trim().toLocaleLowerCase("cs")));
  const scenario = result.scenarios.find((s) => s.id === scenarioId) ?? result.scenarios[0];
  const supplierName = new Map(input.offers.map((o) => [o.supplierId, o.supplierName]));
  const columns = result.suppliers.map((s) => ({ offerId: s.offerId, name: s.supplierName, filename: s.filename }));
  const f = detail.freshness;
  const stale = [f.requestChanged && "požadavek má novější verzi", f.dataChanged && "nabídky, kontrola, párování nebo podmínky se od výpočtu změnily", f.dateChanged && `bylo spočítáno ${formatDate(result.asOf)} (platnost nabídek se mohla změnit)`].filter(Boolean);
  const S = result.summary.status ? STATUS[result.summary.status] : null;

  return (
    <div className="space-y-5">
      {stale.length > 0 && (
        <p role="status" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Toto porovnání je uložené a nemění se: {stale.join("; ")}. Pro aktuální výsledek spusťte porovnání znovu.</span>
        </p>
      )}

      <section aria-labelledby="summary-heading" className="rounded-xl border bg-card p-4">
        <h3 id="summary-heading" className="sr-only">Shrnutí</h3>
        <div className="flex flex-wrap items-center gap-3">
          {S && <Status icon={S.icon} tone={S.tone}>{S.label}</Status>}
          {result.summary.verification === "verified" && <Status icon={CircleCheck} tone="success">Ověřeno</Status>}
          {result.summary.verification === "conditional" && <Status icon={CircleHelp} tone="warning">Podmíněné</Status>}
          <span className="tabular text-table text-muted-foreground">{cur}, {basis} · k {formatDate(result.asOf)} · {input.policy} · {input.solver.version}</span>
        </div>
        <p className="mt-3 text-lg leading-snug font-semibold tracking-tight">{result.summary.headline}</p>
        {result.summary.warnings.length > 0 && (
          <ul className="mt-2 space-y-1">
            {result.summary.warnings.map((w) => <li key={w} className="flex gap-2 text-sm text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span className="text-foreground">{w}</span></li>)}
          </ul>
        )}
      </section>

      <section aria-labelledby="scenarios-heading" className="overflow-hidden rounded-xl border bg-card">
        <h3 id="scenarios-heading" className="border-b px-4 py-3 text-sm font-medium">Scénáře nákupu</h3>
        <p className="px-4 py-2 text-table text-muted-foreground">Vyberte scénář pro rozpis nákupu. Dolní mez je odhad, nikoli nabídka.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-table">
            <thead className="bg-muted/50 text-muted-foreground"><tr>
              <th scope="col" className={th}>Scénář</th><th scope="col" className={th}>Výsledek</th><th scope="col" className={`${th} text-right`}>Celkem</th><th scope="col" className={`${th} text-right`}>Zboží</th>
              <th scope="col" className={`${th} text-right`}>Doprava</th><th scope="col" className={`${th} text-right`}>Poplatky</th><th scope="col" className={th}>Dodavatelé</th><th scope="col" className={`${th} text-right`}>Dolní mez</th>
            </tr></thead>
            <tbody className="divide-y">
              {result.scenarios.map((s) => <ScenarioRow key={s.id} s={s} cur={cur} active={s.id === scenario?.id} onSelect={() => setScenarioId(s.id)} supplierName={supplierName} />)}
            </tbody>
          </table>
        </div>
      </section>

      {scenario && <Allocation scenario={scenario} result={result} supplierName={supplierName} />}

      {result.savings.length > 0 && (
        <section aria-labelledby="savings-heading" className="overflow-hidden rounded-xl border bg-card">
          <h3 id="savings-heading" className="border-b px-4 py-3 text-sm font-medium">Úspora proti srovnávacím základům</h3>
          <ul className="divide-y">
            {result.savings.map((s) => (
              <li key={`${s.baseline}-${s.scenarioId}`} className="grid gap-1 px-4 py-2.5 md:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <p className="text-sm">{s.label}</p>
                  <p className="text-xs text-muted-foreground">{s.available ? [...s.notes].join(" ") : s.reason}</p>
                </div>
                {s.available && s.absolute !== null ? (
                  <p className="tabular text-sm md:text-right">
                    <span className="font-medium">{money(s.absolute, cur)}</span>{s.percent !== null && ` (${formatDecimal(s.percent, 2)} %)`}
                    <span className="block text-xs text-muted-foreground">{money(s.baselineTotal, cur)} → {money(s.scenarioTotal, cur)}{s.conditional && " · podmíněně"}</span>
                  </p>
                ) : <span className="text-table text-muted-foreground">nelze spočítat</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="matrix-heading" className="overflow-hidden rounded-xl border bg-card">
        <h3 id="matrix-heading" className="border-b px-4 py-3 text-sm font-medium">Produkty × dodavatelé <span className="font-normal text-muted-foreground">({cur} {basis}, za požadované množství)</span></h3>
        <div className="flex items-center justify-between gap-3 p-3">
          <Input type="search" aria-label="Filtrovat produkty porovnání" placeholder="Hledat produkt…" className="max-w-xs" value={productFilter} onChange={event => setProductFilter(event.target.value)} />
          <span role="status" className="tabular shrink-0 text-table text-muted-foreground">{visibleLines.length} z {result.lines.length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-table" style={{ minWidth: 220 + columns.length * 190 }}>
            <thead className="bg-muted/50 text-muted-foreground"><tr>
              <th scope="col" className={`${th} sticky left-0 bg-muted`}>Produkt</th>
              {columns.map((c) => <th key={c.offerId} scope="col" className={th}><span className="block text-foreground">{c.name}</span><span className="block max-w-44 truncate text-xs font-normal" title={c.filename}>{c.filename}</span></th>)}
            </tr></thead>
            <tbody className="divide-y">
              {!visibleLines.length && <tr><td className="p-4" colSpan={columns.length + 1}>Hledaný produkt v porovnání není.</td></tr>}
              {visibleLines.map((line) => {
                const lowest = line.lowest.state === "none" ? [] : line.lowest.optionKeys;
                return (
                  <tr key={line.requestLineId}>
                    <th scope="row" className="sticky left-0 bg-card px-3 py-2 text-left align-top font-normal">
                      <span className="block wrap-anywhere">{line.description}</span>
                      <span className="tabular text-xs text-muted-foreground">{formatDecimal(line.quantity)} {line.unit}</span>
                      {line.lowest.state === "none" && <span className="block text-xs text-warning">{line.lowest.reason}</span>}
                    </th>
                    {columns.map((c) => <MatrixCell key={c.offerId} options={line.options.filter((o) => o.offerId === c.offerId)} excluded={line.excluded.filter((e) => e.offerId === c.offerId)} lowest={lowest} conditional={line.lowest.state === "conditional"} cur={cur} unit={line.unit} />)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="suppliers-heading" className="overflow-hidden rounded-xl border bg-card">
        <h3 id="suppliers-heading" className="border-b px-4 py-3 text-sm font-medium">Dodavatelé jako celek</h3>
        <div role="group" aria-labelledby="suppliers-heading" tabIndex={0} className="overflow-x-auto focus-visible:-outline-offset-2">
          <table className="w-full min-w-[820px] text-table">
            <thead className="bg-muted/50 text-muted-foreground"><tr>
              <th scope="col" className={th}>Pořadí</th><th scope="col" className={th}>Dodavatel</th><th scope="col" className={th}>Nabídka</th><th scope="col" className={th}>Pokrytí</th>
              <th scope="col" className={`${th} text-right`}>Zboží</th><th scope="col" className={`${th} text-right`}>Doprava</th><th scope="col" className={`${th} text-right`}>Poplatek</th><th scope="col" className={`${th} text-right`}>Celkem</th>
            </tr></thead>
            <tbody className="divide-y">
              {result.suppliers.map((s) => {
                const c = CATEGORY[s.category];
                return (
                  <tr key={s.offerId}>
                    <td className={`${td} tabular`}>{s.rank ?? "—"}</td>
                    <td className={td}><span className="block">{s.supplierName}</span><span className="text-xs text-muted-foreground">{s.filename}</span></td>
                    <td className={td}><Status icon={s.category === "complete" ? CircleCheck : s.category === "ineligible" ? CircleSlash : CircleHelp} tone={c.tone}>{c.label}</Status></td>
                    <td className={`${td} tabular`}>{s.coveredLineIds.length} / {result.lines.length}
                      <progress aria-label={`Pokrytí · ${s.supplierName}`} className="mt-1 block h-1.5 w-20" max={result.lines.length || 1} value={s.coveredLineIds.length} />{s.missingLineIds.length > 0 && <span className="block text-xs text-muted-foreground">chybí {s.missingLineIds.length}</span>}</td>
                    <td className={`${td} tabular text-right`}>{amount(s.goods, cur)}</td>
                    <td className={`${td} tabular text-right`}>{amount(s.delivery, cur)}</td>
                    <td className={`${td} tabular text-right`}>{amount(s.orderFee, cur)}</td>
                    <td className={`${td} tabular text-right font-medium`}>{amount(s.total, cur)}{s.total.state === "unknown" && s.knownTotal && <span className="block text-xs font-normal text-muted-foreground">známá část {money(s.knownTotal, cur)}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Částečné nabídky se neřadí spolu s úplnými; jejich součet nepokrývá celý požadavek.</p>
      </section>

      <section aria-labelledby="commercial-impact" className="divide-y rounded-xl border bg-card text-sm">
        <h3 id="commercial-impact" className="px-4 py-3 font-medium">Jak podmínky ovlivnily pořadí</h3>
        {result.suppliers.map(s => {
          const offer = input.offers.find(o => o.id === s.offerId)!;
          const best = result.suppliers.find(x => x.rank === 1);
          const explanation = s.rank === 1 ? "Nejnižší celková cena mezi úplnými nabídkami včetně dopravy a poplatků."
            : s.rank && best ? `Vyšší celková cena než u dodavatele ${best.supplierName} (${amount(best.total, cur)}).`
            : s.missingLineIds.length ? `Chybějící položky: ${s.missingLineIds.length}. Nabídku nelze porovnat jako úplnou.`
            : `Bez pořadí · ${CATEGORY[s.category].label}`;
          return <div key={s.offerId} className="space-y-2 p-4 wrap-anywhere">
            <h4 className="font-medium">{s.supplierName} · {amount(s.total, cur)}</h4>
            <p>{explanation}</p>
            <Link className="underline" href={`/documents/${offer.documentId}#commercial`}>{offer.filename}</Link>
            {offer.conditions?.map((m,i) => <p key={i}>{m.message}</p>)}
            {offer.commercialTerms?.facts.map((f,i) => (
              <details key={i}>
                <summary className="cursor-pointer py-1">{({applied:"Započteno",pending_review:"Čeká na kontrolu",rejected:"Zamítnuto",expired:"Platnost skončila",not_yet_valid:"Dosud neplatí",conflict:"Rozpor",unresolved:"Nevyřešená podmínka",information:"Pro informaci",superseded_by_line:"Použita položka",not_applicable:"Nepoužito"})[f.reason]} · {TYPE_LABEL[f.type as TermType]} · {f.summary}</summary>
                <blockquote className="my-1 border-l-2 pl-3 text-muted-foreground">{f.excerpt}</blockquote>
                <Link className="underline" href={`/documents/${f.documentId ?? offer.documentId}#term-${f.termId}`}>Otevřít zdroj {f.locator}</Link>
              </details>
            ))}
          </div>;
        })}
      </section>

      {result.missing.length > 0 && (
        <details className="rounded-xl border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Chybějící obchodní údaje ({result.missing.length})</summary>
          <ul className="divide-y border-t">
            {result.missing.map((m, i) => (
              <li key={i} className="flex gap-3 px-4 py-2 text-sm">
                <span className={`w-28 shrink-0 text-xs ${m.impact === "info" ? "text-muted-foreground" : "text-warning"}`}>{m.impact === "price" ? "ovlivní cenu" : m.impact === "feasibility" ? "ovlivní proveditelnost" : "informace"}</span>
                <span className="min-w-0"><span className="text-muted-foreground">{input.offers.find((o) => o.id === m.offerId)?.supplierName}: </span>{m.message}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <details className="rounded-xl border bg-card">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Předpoklady výpočtu a reprodukovatelnost</summary>
        <div className="space-y-2 border-t p-4 text-sm">
          <ul className="list-disc space-y-1 ps-5">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          <p className="tabular text-xs break-all text-muted-foreground">Otisk vstupu {detail.comparison.inputHash} · spočítal {detail.comparison.createdBy} {new Date(detail.comparison.createdAt).toLocaleString("cs-CZ")} · {String(detail.comparison.diagnostics.elapsedMs ?? "?")} ms</p>
        </div>
      </details>
    </div>
  );
}

function ScenarioRow({ s, cur, active, onSelect, supplierName }: { s: ScenarioResult; cur: string; active: boolean; onSelect: () => void; supplierName: Map<string, string> }) {
  const st = STATUS[s.status];
  return (
    <tr className={active ? "bg-primary/5" : undefined}>
      <th scope="row" className="px-3 py-2 text-left align-top font-normal">
        <button type="button" onClick={onSelect} aria-pressed={active} className="text-left font-medium text-primary underline decoration-primary/35 underline-offset-4 hover:decoration-current">{s.label}</button>
        <details className="mt-0.5 max-w-80 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Zdůvodnění</summary>
          <p className="mt-1">{s.explanation}</p>
        </details>
      </th>
      <td className={td}>
        <Status icon={st.icon} tone={st.tone}>{st.label}</Status>
        {s.verification && <span className={`block text-xs ${s.verification === "verified" ? "text-success" : "text-warning"}`}>{s.verification === "verified" ? "ověřeno" : "podmíněné"}</span>}
      </td>
      <td className={`${td} tabular text-right font-medium whitespace-nowrap`}>{money(s.totals?.total, cur)}</td>
      <td className={`${td} tabular text-right whitespace-nowrap`}>{money(s.totals?.goods, cur)}</td>
      <td className={`${td} tabular text-right whitespace-nowrap`}>{money(s.totals?.delivery, cur)}</td>
      <td className={`${td} tabular text-right whitespace-nowrap`}>{money(s.totals?.fees, cur)}</td>
      <td className={td}>{s.supplierIds.map((id) => supplierName.get(id) ?? id).join(", ") || "—"}</td>
      <td className={`${td} tabular text-right text-muted-foreground`}>{s.optimistic && (!s.totals || s.optimistic.total !== s.totals.total) ? money(s.optimistic.total, cur) : "—"}</td>
    </tr>
  );
}

function Allocation({ scenario, result, supplierName }: { scenario: ScenarioResult; result: ComparisonResult; supplierName: Map<string, string> }) {
  const cur = result.currency;
  const counts = new Map<string, number>();
  for (const row of scenario.allocation) counts.set(row.supplierId, (counts.get(row.supplierId) ?? 0) + 1);
  const lines = new Map(result.lines.map((l) => [l.requestLineId, l]));
  return (
    <section aria-labelledby="allocation-heading" className="overflow-hidden rounded-xl border bg-card">
      <h3 id="allocation-heading" className="border-b px-4 py-3 text-sm font-medium">Nákupní alokace: {scenario.label}</h3>
      {counts.size > 0 && (
        <div className="flex flex-wrap gap-x-8 gap-y-3 px-4 py-3">
          {Array.from(counts, ([id, count]) => (
            <label key={id} className="min-w-36 text-table font-medium">
              {supplierName.get(id) ?? id}
              <span className="tabular ms-2 text-muted-foreground">{count} z {scenario.allocation.length} řádků</span>
              <progress className="mt-1.5 block h-1.5 w-full" value={count} max={scenario.allocation.length} />
            </label>
          ))}
        </div>
      )}
      {scenario.allocation.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{scenario.explanation}</p>
      ) : (
        <div role="group" aria-labelledby="allocation-heading" tabIndex={0} className="overflow-x-auto focus-visible:-outline-offset-2">
          <table className="w-full min-w-[640px] text-table">
            <thead className="bg-muted/50 text-muted-foreground"><tr>
              <th scope="col" className={th}>Produkt</th><th scope="col" className={th}>Dodavatel</th><th scope="col" className={`${th} text-right`}>Nakoupit</th><th scope="col" className={`${th} text-right`}>Přebytek</th><th scope="col" className={`${th} text-right`}>Celkem</th>
            </tr></thead>
            <tbody className="divide-y">
              {scenario.allocation.map((a) => {
                const line = lines.get(a.requestLineId);
                return (
                  <tr key={a.requestLineId}>
                    <td className={td}>{line?.description}</td>
                    <td className={td}>{supplierName.get(a.supplierId)}</td>
                    <td className={`${td} tabular text-right`}>{formatDecimal(a.quantity)} {line?.unit}</td>
                    <td className={`${td} tabular text-right`}>{a.surplus === "0" ? "—" : `${formatDecimal(a.surplus)} ${line?.unit}`}</td>
                    <td className={`${td} tabular text-right`}>{money(a.total, cur)}</td>
                  </tr>
                );
              })}
            </tbody>
            {scenario.totals && (
              <tfoot className="border-t text-muted-foreground">
                {(["goods", "delivery", "fees"] as const).map((k) => <tr key={k}><td colSpan={4} className="px-3 py-1 text-right">{{ goods: "Zboží", delivery: "Doprava", fees: "Poplatky" }[k]}</td><td className="tabular px-3 py-1 text-right">{money(scenario.totals![k], cur)}</td></tr>)}
                <tr className="text-foreground"><td colSpan={4} className="px-3 py-1.5 text-right font-medium">Celkem</td><td className="tabular px-3 py-1.5 text-right font-medium">{money(scenario.totals.total, cur)}</td></tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {scenario.conditions.length > 0 && (
        <ul className="space-y-1 border-t px-4 py-2 text-xs text-muted-foreground">{scenario.conditions.map((c, i) => <li key={i}>Podmínka: {c.message}</li>)}</ul>
      )}
    </section>
  );
}

function MatrixCell({ options, excluded, lowest, conditional, cur, unit }: { options: LineOption[]; excluded: ComparisonResult["lines"][number]["excluded"]; lowest: string[]; conditional: boolean; cur: string; unit: string }) {
  if (!options.length && !excluded.length) return <td className={`${td} text-muted-foreground`}>bez nabídky</td>;
  return (
    <td className={`${td} max-w-56`}>
      {options.map((o) => {
        const best = lowest.includes(o.key);
        return (
          <div key={o.key} className={best ? "rounded-md bg-success/10 p-1.5 -m-1.5" : undefined}>
            <span className="tabular block font-medium">{amount(o.total, cur)}</span>
            <span className="tabular block text-xs text-muted-foreground">{o.unitPrice.state === "known" ? `${formatDecimal(o.unitPrice.value, 2)} ${cur}/${unit}` : "jedn. cena neznámá"}{o.surplus !== "0" && ` · přebytek ${formatDecimal(o.surplus)} ${unit}`}</span>
            {best && <span className="block text-xs font-medium text-success">{conditional ? "Nejnižší (podmíněně)" : "Nejnižší ověřená"}</span>}
            {o.missing.filter((m) => m.impact !== "info").map((m, i) => <span key={i} className="block text-xs text-warning">{m.message}</span>)}
            <details className="mt-1 text-xs">
              <summary className="cursor-pointer text-muted-foreground">Výpočet a zdroje</summary>
              <ul className="mt-1 space-y-0.5">{[...o.implications, ...o.steps].map((s, i) => <li key={i}>{s}</li>)}</ul>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {o.evidence.map((e, i) => <li key={i} className="wrap-anywhere">{e.label}: {e.value ?? "—"} <span className="opacity-80">({e.provenance.kind === "cell" ? (e.provenance.locator ?? e.provenance.cellId ?? "buňka") : e.provenance.kind === "review" ? `opraveno: ${e.provenance.actor}` : e.provenance.kind === "offer_terms" ? `podmínky: ${e.provenance.note}` : e.provenance.kind === "match_decision" ? "párování" : "požadavek"})</span></li>)}
              </ul>
            </details>
          </div>
        );
      })}
      {excluded.map((e) => (
        <div key={e.offerLineId} className="text-xs">
          <Status icon={CircleSlash} tone="neutral">Vyloučeno</Status>
          <ul className="mt-0.5 text-muted-foreground">{e.reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul>
        </div>
      ))}
    </td>
  );
}
