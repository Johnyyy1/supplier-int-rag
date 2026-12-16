"use client";

import { CircleAlert, CircleCheck, CircleDashed, CircleSlash, CircleX, Link2, LoaderCircle, RefreshCw, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { formatDecimal } from "@/components/records/extraction-ui";
import { Status } from "@/components/status";
import { AppDialog, AppDialogBody, AppDialogFooter } from "@/components/ui/app-dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Comparison, Verdict } from "@/lib/matching/engine";
import { api, useApi } from "@/lib/uploads";

type MatchStatus = "unmatched" | "pending" | "auto_linked" | "confirmed" | "distinct";
interface Member { id: string; description: string; supplier: string; manufacturer: string | null; mpn: string | null; gtin: string | null; supplierCode: string | null }
interface ProductRef { id: string; name: string; category: string; members: Member[] }
interface Candidate {
  productId: string; rank: number; verdict: Verdict; explanation: string; comparisons: Comparison[]; rejected: boolean;
  channels: { identifier: number | null; lexical: number | null; semantic: number | null; lexicalScore: number | null; semanticScore: number | null };
  product: ProductRef | null;
}
interface Decision { id: string; action: string; actor: string; reason: string; productId: string | null; createdAt: string }
interface Item {
  id: string; description: string; manufacturer: string | null; mpn: string | null; gtin: string | null; supplierCode: string | null;
  supplier: string | null; category: string; status: MatchStatus; matchedBy: string | null; productId: string | null; product: ProductRef | null;
  offers: { documentId: string; sourceRowId: string; filename: string; unitPrice: string | null; currency: string | null; priceBasisQuantity: string | null; priceBasisUnit: string | null; packaging: string | null }[];
  candidates: Candidate[]; history: Decision[];
}
export interface MatchingState {
  run: { id: string; status: "queued" | "running" | "succeeded" | "failed"; attempts: number; lastError: string | null; finishedAt: string | null } | null;
  lastResult: { channels?: string[]; embeddingModel?: string | null; semanticUnavailable?: string } | null;
  stale: boolean; processing: boolean; policy: string;
  summary: Record<"offerLines" | "products" | "unevaluated" | "pending" | "auto_linked" | "confirmed" | "distinct", number>;
  items: Item[];
}

const STATUS: Record<MatchStatus, { icon: LucideIcon; tone: "success" | "warning" | "neutral" | "info"; label: string }> = {
  pending: { icon: CircleDashed, tone: "warning", label: "Ke kontrole" },
  auto_linked: { icon: Link2, tone: "info", label: "Propojeno automaticky" },
  confirmed: { icon: CircleCheck, tone: "success", label: "Potvrzeno" },
  distinct: { icon: CircleSlash, tone: "neutral", label: "Samostatný produkt" },
  unmatched: { icon: CircleDashed, tone: "neutral", label: "Nevyhodnoceno" },
};
const VERDICT: Record<Verdict, { icon: LucideIcon; tone: "success" | "warning" | "danger"; label: string }> = {
  verified: { icon: CircleCheck, tone: "success", label: "Ověřená shoda" },
  needs_review: { icon: CircleDashed, tone: "warning", label: "Nutná kontrola" },
  incompatible: { icon: CircleX, tone: "danger", label: "Technický rozpor" },
};
const OUTCOME: Record<Comparison["outcome"], { label: string; className: string }> = {
  equal: { label: "Shoda", className: "text-success" },
  compatible: { label: "Liší se balením", className: "text-warning" },
  different: { label: "Rozdíl", className: "text-destructive" },
  uncertain: { label: "Chybí u jedné strany", className: "text-warning" },
  missing: { label: "Neuvedeno", className: "text-muted-foreground" },
};
const ATTRIBUTE: Record<string, string> = {
  manufacturer: "Výrobce", mpn: "Obj. číslo výrobce", ean: "EAN / GTIN", type: "Typ kabelu", conductors: "Počet žil", section: "Průřez (mm²)",
  current: "Jmenovitý proud (A)", poles: "Póly", curve: "Charakteristika", capacity: "Vypínací schopnost (kA)", dimensions: "Rozměry",
  diameter: "Průměr", material: "Materiál", color: "Barva", voltage: "Napětí (V)", power: "Výkon (W)", ip: "Krytí IP", packaging: "Balení",
};
const ACTION: Record<string, string> = { auto_link: "propojeno automaticky", confirm: "potvrzena shoda", reject: "kandidát zamítnut", distinct: "označeno jako samostatný produkt", reopen: "znovu otevřeno" };
const FILTERS: { key: string; label: string; match: (s: MatchStatus) => boolean }[] = [
  { key: "pending", label: "Ke kontrole", match: (s) => s === "pending" },
  { key: "linked", label: "Propojené", match: (s) => s === "auto_linked" || s === "confirmed" },
  { key: "distinct", label: "Samostatné", match: (s) => s === "distinct" },
  { key: "all", label: "Vše", match: () => true },
];
const dateTime = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Prague" });
const identifiers = (p: { manufacturer: string | null; mpn: string | null; gtin: string | null; supplierCode: string | null }) =>
  [p.manufacturer, p.mpn && `obj. č. ${p.mpn}`, p.gtin && `GTIN ${p.gtin}`, p.supplierCode && `kód ${p.supplierCode}`].filter(Boolean).join(" · ");

function MatchStatusLabel({ status }: { status: MatchStatus }) {
  const s = STATUS[status];
  return <Status icon={s.icon} tone={s.tone}>{s.label}</Status>;
}

function RunNotice({ data }: { data: MatchingState }) {
  const run = data.run;
  const notes: { icon: LucideIcon; tone: "warning" | "neutral" | "danger"; text: string }[] = [];
  if (run?.status === "queued" || run?.status === "running")
    notes.push({ icon: LoaderCircle, tone: "neutral", text: data.processing ? "Párování počká, až doběhne zpracování dokumentů." : "Párování běží na serveru. Výsledky se zobrazí automaticky." });
  else if (data.stale) notes.push({ icon: RefreshCw, tone: "warning", text: "Od posledního párování se změnila data. Spusťte párování znovu." });
  if (run?.status === "failed" && run.lastError) notes.push({ icon: CircleAlert, tone: "danger", text: `Poslední párování selhalo: ${run.lastError}` });
  if (data.lastResult?.semanticUnavailable)
    notes.push({ icon: CircleAlert, tone: "warning", text: "Sémantické vyhledávání nebylo dostupné; kandidáti jsou jen z identifikátorů a textové podobnosti." });
  if (!notes.length) return null;
  return (
    <ul className="space-y-1 px-4 pt-3" aria-live="polite">
      {notes.map((n) => <li key={n.text}><Status icon={n.icon} tone={n.tone} className="whitespace-normal">{n.text}</Status></li>)}
    </ul>
  );
}

/**
 * Product matching for a project: which offer lines describe the same
 * canonical product. Automatic links need a verified identifier and agreeing
 * specifications; everything else waits here for a person.
 */
export function ProductMatching({ projectId }: { projectId: string }) {
  const { data, error, loading, reload } = useApi<MatchingState>(`/api/projects/${projectId}/matching`, (d) =>
    d.run?.status === "queued" || d.run?.status === "running" || d.processing,
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("pending");
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      await api.matching(projectId, { action: "start" });
      toast("Párování zařazeno do fronty");
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <section className="rounded-xl border bg-card p-4 text-sm" role="status">Načítám párování produktů…</section>;
  if (!data)
    return (
      <section className="rounded-xl border bg-card p-4 text-sm">
        <p className="text-destructive">{error?.message ?? "Párování se nepodařilo načíst."}</p>
        <Button className="mt-2" variant="outline" onClick={reload}>Zkusit znovu</Button>
      </section>
    );

  const { summary } = data;
  const active = FILTERS.find((f) => f.key === filter)!;
  const needle = query.trim().toLocaleLowerCase("cs");
  const shown = data.items.filter((i) => active.match(i.status) &&
    [i.description, i.supplier, identifiers(i)].some(value => value?.toLocaleLowerCase("cs").includes(needle)));
  const running = data.run?.status === "queued" || data.run?.status === "running";
  const item = data.items.find((i) => i.id === openId) ?? null;
  const channels = data.lastResult?.channels;

  return (
    <section aria-labelledby="matching-heading" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 id="matching-heading" className="text-sm font-medium">Párování produktů</h2>
          <p className="tabular mt-0.5 text-table text-muted-foreground">
            {summary.products} produktů z {summary.offerLines} řádků nabídek
            {data.run?.finishedAt && ` · naposledy ${dateTime.format(new Date(data.run.finishedAt))}`}
            {channels && ` · hledáno: ${channels.map((c) => ({ identifier: "identifikátory", lexical: "text", semantic: "sémantika" })[c] ?? c).join(", ")}`}
          </p>
        </div>
        <Button variant="outline" onClick={start} disabled={busy || running}>
          <RefreshCw aria-hidden="true" className={running ? "animate-spin motion-reduce:animate-none" : undefined} />
          {running ? "Párování běží" : "Spustit párování"}
        </Button>
      </div>
      <RunNotice data={data} />

      <div role="group" aria-label="Filtr stavu" className="flex flex-wrap gap-1 px-4 pt-3">
        <Input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Hledat pro párování" placeholder="Produkt, kód nebo dodavatel…" className="h-8 max-w-xs" />
        {FILTERS.map((f) => {
          const count = data.items.filter((i) => f.match(i.status)).length;
          return (
            <Button key={f.key} size="sm" variant={filter === f.key ? "secondary" : "ghost"} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label} <span className="tabular text-muted-foreground">{count}</span>
            </Button>
          );
        })}
        {summary.unevaluated > 0 && <span className="tabular self-center px-2 text-table text-muted-foreground">{summary.unevaluated} zatím nevyhodnoceno</span>}
      </div>

      {data.items.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">
          {summary.offerLines ? "Párování zatím neproběhlo." : "Zatím žádné zkontrolované řádky nabídek k párování."}
        </p>
      ) : shown.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{needle ? "Ve vybraném stavu nebyla nalezena shoda. Zkuste jiný název nebo kód." : filter === "pending" ? "Nic nečeká na kontrolu." : "Žádné položky v tomto stavu."}</p>
      ) : (
        <ul className="mt-2 divide-y border-t">
          {shown.map((i) => {
            const top = i.candidates.find((c) => !c.rejected && c.productId !== i.productId) ?? i.candidates[0];
            return (
              <li key={i.id} className="grid gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="text-sm wrap-anywhere">{i.description}</p>
                  <p className="text-xs text-muted-foreground wrap-anywhere">{[i.supplier, identifiers(i)].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="min-w-0 text-table">
                  <MatchStatusLabel status={i.status} />
                  {(i.status === "auto_linked" || i.status === "confirmed") && i.product && (
                    <p className="truncate text-xs text-muted-foreground">s {i.product.members.length - 1} dalšími položkami dodavatelů</p>
                  )}
                  {i.status === "pending" && top && <p className="truncate text-xs text-muted-foreground">Kandidát: {top.product?.name ?? "—"}</p>}
                </div>
                <Button variant="outline" size="sm" onClick={() => setOpenId(i.id)}>
                  {i.status === "pending" ? "Rozhodnout" : "Detail"}<span className="sr-only">: {i.description}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {item && <MatchDialog projectId={projectId} item={item} onClose={() => setOpenId(null)} reload={reload} />}
    </section>
  );
}

function MatchDialog({ projectId, item, onClose, reload }: { projectId: string; item: Item; onClose: () => void; reload: () => void }) {
  const decided = item.status === "confirmed" || item.status === "distinct" || item.status === "auto_linked";
  const others = item.candidates;
  // A linked item opens on the product it is linked to; an open one on its first plausible candidate.
  const initial = (decided && others.find((c) => c.productId === item.productId)) || others.find((c) => c.verdict !== "incompatible" && !c.rejected) || others[0];
  const [selected, setSelected] = useState(initial?.productId ?? null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showExcluded, setShowExcluded] = useState(false);
  const candidate = item.candidates.find((c) => c.productId === selected) ?? null;
  const excluded = others.filter((c) => c.verdict === "incompatible" && c.productId !== selected).length;
  const listed = showExcluded ? others : others.filter((c) => c.verdict !== "incompatible" || c.productId === selected);
  const linked = !!candidate && candidate.productId === item.productId;

  async function decide(action: "confirm" | "reject" | "distinct" | "reopen") {
    if (!reason.trim()) return setError("Uveďte důvod rozhodnutí, zůstane v historii.");
    setBusy(true);
    setError("");
    try {
      await api.matching(projectId, { supplierProductId: item.id, action, productId: action === "confirm" || action === "reject" ? selected : undefined, reason: reason.trim(), expected: { status: item.status, productId: item.productId } });
      toast("Rozhodnutí uloženo", { description: "Párování se přepočítá na pozadí." });
      setReason("");
      reload();
      if (action !== "reject") onClose();
    } catch (e) {
      setError((e as Error).message);
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog open onOpenChange={(open) => !open && onClose()} title={item.description} loading={busy}
      description="Shodu potvrďte jen tehdy, když jde o zaměnitelný produkt. Podobný název nestačí; rozdílné rozměry, materiál nebo balení nejsou automaticky zaměnitelné."
      contentProps={{ className: "sm:max-w-[min(64rem,calc(100vw-2rem))]" }}>
      <AppDialogBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <MatchStatusLabel status={item.status} />
          {item.product && decided && <span className="text-table text-muted-foreground">Kanonický produkt: {item.product.name}</span>}
        </div>

        {others.length > 0 && (
          <fieldset>
            <legend className="text-table text-muted-foreground">Kandidáti ({others.length})</legend>
            <div className="mt-1 flex flex-wrap gap-1">
              {listed.map((c) => (
                <Button key={c.productId} size="sm" variant={selected === c.productId ? "secondary" : "ghost"} aria-pressed={selected === c.productId} onClick={() => setSelected(c.productId)}
                  className="h-auto max-w-full py-1.5 text-left whitespace-normal">
                  <span className="tabular text-muted-foreground">{c.productId === item.productId ? "Propojeno" : `#${c.rank}`}</span>
                  <span className="wrap-anywhere">{c.product?.name ?? "Produkt"}</span>
                  <Status icon={VERDICT[c.verdict].icon} tone={c.rejected ? "neutral" : VERDICT[c.verdict].tone}>{c.rejected ? "Zamítnuto" : VERDICT[c.verdict].label}</Status>
                </Button>
              ))}
              {excluded > 0 && (
                <Button size="sm" variant="ghost" className="text-muted-foreground" aria-expanded={showExcluded} onClick={() => setShowExcluded((v) => !v)}>
                  {showExcluded ? "Skrýt vyloučené" : `Vyloučené pro technický rozpor (${excluded})`}
                </Button>
              )}
            </div>
          </fieldset>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border p-3">
            <h3 className="text-table font-medium text-muted-foreground">Tato položka · {item.supplier}</h3>
            <p className="mt-1 text-sm wrap-anywhere">{item.description}</p>
            <p className="text-xs text-muted-foreground wrap-anywhere">{identifiers(item) || "Bez identifikátorů"}</p>
            <ul className="mt-2 space-y-1 text-xs">
              {item.offers.map((o) => (
                <li key={`${o.documentId}-${o.sourceRowId}`} className="wrap-anywhere">
                  <Link href={`/documents/${o.documentId}`} className="underline-offset-2 hover:underline">{o.filename}</Link>
                  <span className="text-muted-foreground"> · řádek {o.sourceRowId}</span>
                  {o.unitPrice && <span className="tabular"> · {formatDecimal(o.unitPrice, 2)} {o.currency} / {o.priceBasisQuantity && o.priceBasisQuantity !== "1" ? `${formatDecimal(o.priceBasisQuantity)} ` : ""}{o.priceBasisUnit}</span>}
                  {o.packaging && <span className="text-muted-foreground"> · balení {o.packaging}</span>}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border p-3">
            <h3 className="text-table font-medium text-muted-foreground">{linked ? "Propojený produkt" : `Kandidát${candidate ? ` #${candidate.rank}` : ""}`}</h3>
            {candidate?.product ? (
              <>
                <p className="mt-1 text-sm wrap-anywhere">{candidate.product.name}</p>
                <ul className="mt-2 space-y-1 text-xs">
                  {candidate.product.members.map((m) => (
                    <li key={m.id} className="wrap-anywhere">
                      <span className="font-medium">{m.supplier}</span>: {m.description}
                      {identifiers(m) && <span className="text-muted-foreground"> · {identifiers(m)}</span>}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">Žádný kandidát v katalogu pracovního prostoru.</p>
            )}
          </div>
        </div>

        {candidate && (
          <div className="space-y-2">
            <p className="text-sm">
              <Status icon={VERDICT[candidate.verdict].icon} tone={VERDICT[candidate.verdict].tone}>{VERDICT[candidate.verdict].label}</Status>{" "}
              <span className="wrap-anywhere">{candidate.explanation}</span>
            </p>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-table">
                <caption className="sr-only">Porovnání parametrů</caption>
                <thead className="bg-muted/50 text-left text-muted-foreground">
                  <tr><th scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">Parametr</th><th scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">Tato položka</th><th scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">Kandidát</th><th scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">Výsledek</th></tr>
                </thead>
                <tbody className="divide-y">
                  {candidate.comparisons.map((c) => (
                    <tr key={c.attribute}>
                      <th scope="row" className="px-3 py-1.5 text-left font-normal">{ATTRIBUTE[c.attribute] ?? c.attribute}</th>
                      <td className="tabular px-3 py-1.5 wrap-anywhere">{c.left ?? "—"}</td>
                      <td className="tabular px-3 py-1.5 wrap-anywhere">{c.right ?? "—"}</td>
                      <td className={`px-3 py-1.5 ${OUTCOME[c.outcome].className}`}>
                        {OUTCOME[c.outcome].label}
                        {!c.trusted && c.outcome !== "missing" && <span className="block text-xs text-muted-foreground">odvozeno z popisu</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Nalezeno přes:{" "}
              {[
                candidate.channels.identifier && `identifikátor (#${candidate.channels.identifier})`,
                candidate.channels.lexical && `podobnost textu (#${candidate.channels.lexical}${candidate.channels.lexicalScore != null ? `, ${candidate.channels.lexicalScore.toFixed(2)}` : ""})`,
                candidate.channels.semantic && `sémantika (#${candidate.channels.semantic})`,
              ].filter(Boolean).join(", ") || "—"}
              . Podobnost slouží jen k vyhledání kandidátů, není důkazem shody.
            </p>
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="match-reason">Důvod rozhodnutí</Label>
          <Textarea id="match-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Např. ověřeno v katalogovém listu výrobce" aria-invalid={!!error && !reason.trim()} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>

        {item.history.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">Historie rozhodnutí ({item.history.length})</summary>
            <ol className="mt-2 space-y-1 text-table">
              {[...item.history].reverse().map((h) => (
                <li key={h.id} className="wrap-anywhere">
                  <span className="tabular text-muted-foreground">{dateTime.format(new Date(h.createdAt))}</span> · {h.actor === "system" ? "Systém" : h.actor}: {ACTION[h.action] ?? h.action}
                  <span className="text-muted-foreground"> · {h.reason}</span>
                </li>
              ))}
            </ol>
          </details>
        )}
      </AppDialogBody>
      <AppDialogFooter>
        {decided ? (
          <Button variant="outline" disabled={busy} onClick={() => decide("reopen")}>Znovu otevřít</Button>
        ) : (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => decide("distinct")}>Samostatný produkt</Button>
            <Button variant="outline" disabled={busy || !candidate || candidate.rejected} onClick={() => decide("reject")}>Zamítnout kandidáta</Button>
            <Button disabled={busy || !candidate || candidate.rejected || candidate.verdict === "incompatible"} onClick={() => decide("confirm")}>
              {candidate?.verdict === "incompatible" ? "Rozpor nelze potvrdit" : "Potvrdit shodu"}
            </Button>
          </>
        )}
      </AppDialogFooter>
    </AppDialog>
  );
}
