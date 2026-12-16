"use client";

import { Archive, ChevronRight, CircleCheck, CircleDashed, CircleHelp, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Status } from "@/components/status";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/app-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/format";
import { api, useApi } from "@/lib/uploads";
import type { ProcurementCatalog } from "@/server/procurement/catalog";
import type { ChargeInput } from "@/server/procurement/offer-terms";
import { OfferTermsDialog } from "./offer-terms-dialog";

const REQUEST_STATUS = {
  draft: { icon: CircleDashed, tone: "neutral", label: "Rozpracovaný" },
  ready: { icon: CircleCheck, tone: "success", label: "Připravený" },
  archived: { icon: Archive, tone: "neutral", label: "Archivovaný" },
} as const;

const charge = (c: ChargeInput) => (c.state === "unknown" ? null : c.state === "none" ? "žádný" : `${c.amount} ${c.vat === "excl" ? "bez DPH" : "s DPH"}`);

/** Procurement requests of the project and the commercial terms of its offers. */
export function ProcurementSection({ projectId }: { projectId: string }) {
  const { data, error, reload } = useApi<ProcurementCatalog>(`/api/projects/${projectId}/procurement`);
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setCreateError("Zadejte název požadavku.");
    setBusy(true);
    try {
      const { id } = await api.send<{ id: string }>(`/api/projects/${projectId}/procurement`, "POST", { name });
      router.push(`/procurement/${id}`);
    } catch (e) {
      setCreateError((e as Error).message);
      setBusy(false);
    }
  }

  const editingOffer = data?.offers.find((o) => o.versionId === editing);
  return (
    <>
      <section aria-labelledby="requests-heading" className="overflow-hidden card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
          <h2 id="requests-heading" className="text-[15px] font-semibold">Nákupní požadavky</h2>
          <Button size="sm" variant="outline" onClick={() => { setName(""); setCreateError(null); setCreating(true); }} disabled={!data}>
            <Plus aria-hidden="true" />Nový požadavek
          </Button>
        </div>
        {!data ? (
          (error ? <p className="px-5 py-4 text-sm text-muted-foreground" role="alert">{error.message}</p>
          : <div role="status" aria-label="Načítám…" className="space-y-2 p-5"><div className="skeleton h-5 w-2/3 rounded" /><div className="skeleton h-5 w-1/2 rounded" /></div>)
        ) : data.requests.length === 0 ? (
          <p className="px-5 py-4 text-sm text-pretty text-muted-foreground">
            Zatím žádný požadavek. Požadavek určuje produkty a množství, které chcete nakoupit; porovnání pak počítá jen se schválenými řádky a potvrzenými shodami produktů.
          </p>
        ) : (
          <ul className="divide-y">
            {data.requests.map((r) => {
              const s = REQUEST_STATUS[r.status];
              return (
                <li key={r.id} className="group relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-hover/50">
                  <div className="min-w-0">
                    <Link href={`/procurement/${r.id}`} className="text-sm font-medium wrap-anywhere outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">{r.name}</Link>
                    <p className="tabular mt-0.5 text-xs text-muted-foreground">verze {r.currentVersion} · upraveno {formatDate(String(r.updatedAt))} · {r.createdBy}</p>
                  </div>
                  <span className="flex items-center gap-2"><Status icon={s.icon} tone={s.tone}>{s.label}</Status><ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" /></span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {data && data.offers.length > 0 && (
        <section aria-labelledby="terms-heading" className="overflow-hidden card">
          <h2 id="terms-heading" className="border-b px-5 py-3.5 text-[15px] font-semibold">Obchodní podmínky nabídek</h2>
          <ul className="divide-y">
            {data.offers.map((o) => {
              const t = o.terms?.terms;
              const parts = t ? [["Doprava", charge(t.deliveryFee)], ["Poplatek", charge(t.orderFee)], ["Minimum", charge(t.minimumOrderValue)]] as const : [];
              const unknown = !t || parts.some(([, v]) => v === null);
              return (
                <li key={o.versionId} className="grid gap-x-4 gap-y-2 px-5 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                  <div className="min-w-0">
                    <p className="text-sm font-medium wrap-anywhere">{o.supplierName} <span className="font-normal text-muted-foreground">· {o.filename}</span></p>
                    <p className="tabular mt-0.5 text-xs text-muted-foreground">
                      {t ? parts.map(([k, v]) => `${k}: ${v ?? "neznámé"}`).join(" · ") : "Podmínky nezadány: doprava, poplatky a minimum jsou neznámé."}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {unknown ? <Status icon={CircleHelp} tone="warning">Neúplné</Status> : <Status icon={CircleCheck} tone="success">Zadáno</Status>}
                    <Button size="sm" variant="outline" onClick={() => setEditing(o.versionId)} aria-label={`Upravit podmínky – ${o.supplierName}`}>Upravit</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <FormDialog open={creating} onOpenChange={setCreating} size="compact" loading={busy} onSubmit={create} title="Nový nákupní požadavek"
        actions={<><Button type="button" variant="outline" onClick={() => setCreating(false)} disabled={busy}>Zrušit</Button><Button type="submit" disabled={busy}>{busy ? "Zakládám…" : "Založit"}</Button></>}>
        <div className="space-y-1">
          <Label htmlFor="request-name">Název</Label>
          <Input id="request-name" autoFocus className="h-10" value={name} onChange={(e) => setName(e.target.value)} placeholder="Např. Rozvaděč RH1 – jističe" aria-invalid={!!createError} aria-describedby={createError ? "request-name-error" : undefined} />
          {createError && <p id="request-name-error" role="alert" className="text-sm text-destructive">{createError}</p>}
        </div>
      </FormDialog>
      {editingOffer && (
        <OfferTermsDialog key={`${editingOffer.versionId}:${editingOffer.terms?.id}`} projectId={projectId} offer={editingOffer} open onOpenChange={(open) => !open && setEditing(null)} onSaved={reload} />
      )}
    </>
  );
}
