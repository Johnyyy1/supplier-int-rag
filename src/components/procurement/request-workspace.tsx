"use client";

import { Archive, MessagesSquare, ArchiveRestore, ArrowLeft, Calculator, CircleAlert, Copy, Download, FolderSearch, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCopilotScope } from "@/components/app/shell-context";
import { SectionNav } from "@/components/section-nav";
import { ComparisonView, type ComparisonDetail } from "@/components/procurement/comparison-view";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { RequestPayload } from "@/lib/procurement/terms";
import { api, useApi } from "@/lib/uploads";
import type { ProcurementCatalog } from "@/server/procurement/catalog";
import { BASE_UNITS, CURRENCIES } from "@/server/pipeline/units";

interface RequestDetail {
  request: { id: string; projectId: string; name: string; status: "draft" | "ready" | "archived"; currentVersion: number };
  current: { id: string; version: number; name: string; description: string; payload: RequestPayload };
  history: { id: string; version: number; createdBy: string; createdAt: string }[];
  comparisons: { id: string; requestVersionId: string; status: string | null; verification: string | null; createdAt: string; createdBy: string }[];
}

const NONE = "__none";

const th = "px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap";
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
  useCopilotScope(useMemo(() => ({ request: id, ...(comparisonId ? { comparison: comparisonId } : {}) }), [id, comparisonId]));

  if (loading) return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 pt-3 pb-6 md:px-6" role="status" aria-label="Načítám požadavek…">
      <div className="skeleton h-4 w-32 rounded" /><div className="skeleton h-8 w-80 max-w-full rounded-lg" />
      <div className="skeleton h-56 rounded-2xl" /><div className="skeleton h-72 rounded-2xl" />
    </div>
  );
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
    <div className="purchase mx-auto max-w-[1600px] space-y-5 px-4 pt-3 pb-6 md:px-6">
      <header className="space-y-2">
        <Link href={`/projects/${data.request.projectId}`} className="group inline-flex items-center gap-1 text-table text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="size-3.5 transition-transform group-hover:-translate-x-0.5" aria-hidden="true" />{catalog?.project.name ?? "Projekt"}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] wrap-anywhere">{data.current.name}</h1>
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
        <div className="card flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="tabular text-table text-muted-foreground">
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

      {errorText && <p role="alert" className="flex gap-2 rounded-xl bg-destructive/8 px-4 py-3 text-sm text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{errorText}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {showBuilder && <Button variant="outline" onClick={() => save()} disabled={archived || !dirty || !!busy}><Save aria-hidden="true" />{busy === "save" ? "Ukládám…" : "Uložit verzi"}</Button>}
        {showBuilder && data.request.status === "draft" && <Button variant="outline" onClick={() => save("ready")} disabled={archived || !!busy}>Označit jako připravený</Button>}
        <Button onClick={compare} disabled={archived || !draft.payload.lines.length || !!busy}><Calculator aria-hidden="true" />{busy === "compare" ? "Počítám…" : dirty ? "Uložit a porovnat" : "Porovnat nabídky"}</Button>
        {dirty && <span className="text-table text-muted-foreground">Neuložené změny{comparisonId && " · výsledky a export vycházejí z uložené verze"}</span>}
      </div>

      {data.comparisons.length > 0 && (
        <section aria-labelledby="comparison-heading" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 pt-3">
            <h2 id="comparison-heading" className="text-lg font-semibold tracking-[-0.01em]">Porovnání</h2>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="comparison-pick" className="text-xs text-muted-foreground">Uložená porovnání</Label>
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
          {displayed ? <ComparisonView key={comparisonId} detail={displayed} /> : (comparison.error ? <p role="status" className="card p-5 text-sm text-muted-foreground">{comparison.error.message}</p> : <div role="status" aria-label="Načítám porovnání…" className="space-y-4"><div className="skeleton h-52 rounded-2xl" /><div className="skeleton h-64 rounded-2xl" /></div>)}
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

      <section aria-labelledby="lines-heading" className="card relative">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5 sm:px-5">
          <h2 id="lines-heading" className="text-[15px] font-semibold">Požadované produkty <span className="tabular font-normal text-muted-foreground">({p.lines.length})</span></h2>
          <div className="relative w-full max-w-sm">
            <Label htmlFor="product-search" className="sr-only">Přidat produkt z katalogu</Label>
            <Input id="product-search" type="search" onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} className="h-10" placeholder="Přidat produkt: název, výrobce, kód…" value={query} onChange={(e) => setQuery(e.target.value)}
              aria-controls={query.trim() ? "product-results" : undefined} aria-describedby="product-search-help" autoComplete="off" />
            <p id="product-search-help" className="sr-only">Výsledky se zobrazí pod polem; tabulátorem přejděte na produkt a stiskněte Enter.</p>
            {query.trim() && (
              <ul id="product-results" aria-label="Nalezené produkty" className="popover absolute z-20 mt-1.5 max-h-80 w-full overflow-y-auto rounded-xl bg-popover p-1 shadow-floating">
                {results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{catalog ? "Nic nenalezeno." : "Načítám katalog…"}</li>}
                {results.map((x) => (
                  <li key={x.id}>
                    <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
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
              <thead className="bg-hover/60 text-muted-foreground"><tr>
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

      <details className="card group overflow-hidden" open={p.preferredSupplierIds.length + p.excludedSupplierIds.length > 0 || p.maxSuppliers !== null || undefined}>
        <summary className="cursor-pointer px-5 py-3.5 text-sm font-semibold">Omezení a srovnávací základ
          <span className="ms-2 text-table font-normal text-muted-foreground">{p.currency} · {p.priceBasis === "net" ? "bez DPH" : "s DPH"}{p.maxSuppliers !== null && ` · limit dodavatelů: ${p.maxSuppliers}`}</span>
        </summary>
        <div className="grid gap-5 border-t p-5 lg:grid-cols-2">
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
