"use client";
import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleDashed, CircleSlash, History, PencilLine, RefreshCw, TriangleAlert } from "lucide-react";
import { Status } from "@/components/status";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/section-header";
import { api, type DocumentDetail } from "@/lib/uploads";
import {
  describeRule,
  FLAG_LABEL,
  SCOPE_LABEL,
  SCOPE_LEVELS,
  STATUS_LABEL,
  TYPE_LABEL,
  TYPE_RULES,
  type RuleKind,
  type StoredTerm,
  type Money,
  type TermValue,
} from "@/lib/commercial/terms";

const STATUS_ICON = {
  proposed: { icon: CircleDashed, tone: "warning" },
  approved: { icon: CircleCheck, tone: "success" },
  corrected: { icon: PencilLine, tone: "info" },
  rejected: { icon: CircleSlash, tone: "neutral" },
  changed: { icon: RefreshCw, tone: "warning" },
} as const;
const actions = { approve: "Schválit", correct: "Opravit", reject: "Zamítnout", reopen: "Znovu otevřít" };
const kinds: Record<RuleKind, string> = {
  charge: "Poplatek",
  threshold: "Hranice",
  quantity: "Množství",
  discount: "Sleva",
  days: "Lhůta",
  early_payment: "Skonto",
  vat: "DPH",
  date: "Datum",
  none: "Výslovně žádná",
  availability: "Dostupnost",
  text: "Slovní podmínka",
};
const field =
  "mt-1 block min-h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base focus-visible:outline-2 focus-visible:outline-ring";
const units = ["ks", "kg", "m", "bal"];
const vat = { incl: "S DPH", excl: "Bez DPH" };
function pick(
  name: string,
  label: string,
  options: readonly string[] | Record<string, string>,
  value?: string | null,
  optional = false,
) {
  return (
    <label>
      {label}
      <select className={field} name={name} defaultValue={value ?? ""}>
        {optional && <option value="">Neuvedeno</option>}
        {Object.entries(Array.isArray(options) ? Object.fromEntries(options.map((v) => [v, v])) : options).map(([v, l]) => (
          <option key={v} value={v}>
            {String(l)}
          </option>
        ))}
      </select>
    </label>
  );
}
function input(name: string, label: string, value?: string | number | null, type = "text", required = false) {
  return (
    <label>
      {label}
      <input
        className={field}
        name={name}
        type={type}
        required={required}
        defaultValue={value ?? ""}
        min={type === "number" ? 0 : undefined}
      />
    </label>
  );
}
function money(prefix: string, label: string, m?: Money | null, optional = false) {
  return (
    <>
      {input(prefix, label, m?.amount, "text", !optional)}
      {pick(prefix + "Currency", label + " · měna", ["CZK", "EUR", "USD", "PLN", "GBP"], m?.currency, true)}
      {pick(prefix + "Vat", label + " · DPH", vat, m?.vat, true)}
    </>
  );
}
function RuleEditor({ term, items }: { term: StoredTerm; items: DocumentDetail["items"] }) {
  const r = term.rule;
  const [kind, setKind] = useState(r.kind);
  const [scope, setScope] = useState(term.scope.level);
  const qty = r.kind === "discount" ? r.fromQuantity : "quantity" in r ? r : null;
  return (
    <>
      <label>
        Pravidlo
        <select className={field} name="kind" value={kind} onChange={(e) => setKind(e.target.value as RuleKind)}>
          {TYPE_RULES[term.type].map((k) => (
            <option key={k} value={k}>
              {kinds[k]}
            </option>
          ))}
        </select>
      </label>
      {(kind === "charge" || kind === "threshold") && money("amount", "Částka", "amount" in r ? r.amount : null)}
      {kind === "charge" && money("below", "Jen pro objednávky pod", r.kind === "charge" ? r.below : null, true)}
      {kind === "threshold" &&
        pick("comparator", "Hranice", { gte: "Od včetně", gt: "Nad" }, r.kind === "threshold" ? r.comparator : "gte")}
      {(kind === "discount" || kind === "early_payment") &&
        input("percent", "Sleva (%)", "percent" in r ? r.percent : null, "text", true)}
      {kind === "discount" &&
        term.type === "volume_discount" &&
        money("fromAmount", "Od částky", r.kind === "discount" ? r.fromAmount : null)}
      {(kind === "quantity" || kind === "availability" || (kind === "discount" && term.type === "quantity_discount")) && (
        <>
          {input("quantity", kind === "discount" ? "Od množství" : "Množství", qty?.quantity, "text", kind !== "availability")}
          {pick("unit", "Jednotka", units, qty?.unit, true)}
        </>
      )}
      {kind === "availability" &&
        pick(
          "status",
          "Dostupnost",
          { in_stock: "Skladem", limited: "Omezená", on_request: "Na dotaz", out_of_stock: "Není skladem" },
          r.kind === "availability" ? r.status : "in_stock",
        )}
      {kind === "days" && (
        <>
          {input("days", "Počet dní", r.kind === "days" ? r.days : null, "number", true)}
          {pick("dayKind", "Dny", { calendar: "Kalendářní", business: "Pracovní" }, r.kind === "days" ? r.dayKind : "calendar")}
        </>
      )}
      {kind === "early_payment" &&
        input("withinDays", "Platba do (dní)", r.kind === "early_payment" ? r.withinDays : null, "number", true)}
      {kind === "vat" && (
        <>
          {pick("vat", "DPH", vat, r.kind === "vat" ? r.vat : "excl")}
          {input("rate", "Sazba (%)", r.kind === "vat" ? r.rate : null)}
        </>
      )}
      {kind === "date" && input("date", "Datum", r.kind === "date" ? r.date : null, "date", true)}
      {kind === "text" &&
        pick(
          "effect",
          "Vliv",
          { unresolved: "Nevyřešeno", no_effect: "Bez vlivu na nákup" },
          r.kind === "text" ? r.effect : "unresolved",
        )}
      <label>
        Rozsah
        <select className={field} name="level" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
          {SCOPE_LEVELS.map((s) => (
            <option key={s} value={s}>
              {SCOPE_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      {scope === "product" && (
        <label>
          Řádek nabídky
          <select required className={field} name="sourceRowId" defaultValue={term.scope.sourceRowId ?? ""}>
            <option value="">Vyberte položku</option>
            {items.map((i) => (
              <option key={i.sourceRowId} value={i.sourceRowId}>
                {i.sourceRowId} · {i.description}
              </option>
            ))}
          </select>
        </label>
      )}
      {input("text", "Upřesnění rozsahu", term.scope.text)}
      {input("from", "Platí od", term.validity.from, "date")}
      {input("until", "Platí do", term.validity.until, "date")}
    </>
  );
}

function correction(data: FormData) {
  const get = (k: string) => data.get(k)?.toString().trim() || null;
  const decimal = (k: string) => get(k)?.replace(",", ".") ?? null;
  const amount = (k: string) => (get(k) ? { amount: decimal(k), currency: get(k + "Currency"), vat: get(k + "Vat") } : null);
  const qty = { quantity: decimal("quantity"), unit: get("unit") };
  const kind = get("kind");
  const rule = () => {
    switch (kind) {
      case "charge":
        return { kind, amount: amount("amount"), below: amount("below") };
      case "threshold":
        return { kind, amount: amount("amount"), comparator: get("comparator") };
      case "quantity":
        return { kind, ...qty };
      case "discount":
        return { kind, percent: decimal("percent"), fromQuantity: qty.quantity ? qty : null, fromAmount: amount("fromAmount") };
      case "days":
        return { kind, days: Number(get("days")), dayKind: get("dayKind") };
      case "early_payment":
        return { kind, percent: decimal("percent"), withinDays: Number(get("withinDays")) };
      case "vat":
        return { kind, vat: get("vat"), rate: decimal("rate") };
      case "date":
        return { kind, date: get("date") };
      case "availability":
        return { kind, ...qty, status: get("status") };
      case "text":
        return { kind, effect: get("effect") };
      case "none":
        return { kind };
    }
  };
  return {
    rule: rule(),
    scope: { level: get("level"), text: get("text"), sourceRowId: get("sourceRowId") },
    validity: { from: get("from"), until: get("until") },
  };
}
function summary(t: StoredTerm, v: TermValue) {
  return [
    describeRule(t.type, v.rule),
    SCOPE_LABEL[v.scope.level],
    v.scope.sourceRowId,
    v.scope.text,
    v.validity.from && "od " + v.validity.from,
    v.validity.until && "do " + v.validity.until,
  ]
    .filter(Boolean)
    .join(" · ");
}
type Props = { data: DocumentDetail; reload: () => void; active: boolean };
function Proposal({ term: t, data, reload, active }: Props & { term: StoredTerm }) {
  const [edit, setEdit] = useState<"correct" | "reject" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (edit) formRef.current?.querySelector<HTMLElement>("select,textarea")?.focus();
  }, [edit]);
  const history = data.termHistory.filter((e) => e.termKey === t.key);
  async function decide(action: keyof typeof actions, form?: FormData) {
    setBusy(true);
    setError("");
    try {
      await api.send("/api/documents/" + t.documentId + "/terms", "POST", {
        runId: t.runId,
        key: t.key,
        basis: t.basis,
        action,
        note: form?.get("note"),
        value: form && action === "correct" ? correction(form) : undefined,
      });
      setEdit(null);
      title.current?.focus();
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="space-y-2.5 px-4 py-4 text-sm wrap-anywhere sm:px-5" id={"term-" + t.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={title} tabIndex={-1} className="font-medium">
          {TYPE_LABEL[t.type]}
        </h3>
        <span role="status"><Status icon={STATUS_ICON[t.status].icon} tone={STATUS_ICON[t.status].tone}>{STATUS_LABEL[t.status]}</Status></span>
      </div>
      <p className="tabular">{summary(t, t)}</p>
      {t.flags.includes("instruction_like") && (
        <strong className="flex gap-2 rounded-lg bg-warning-subtle px-3 py-2.5 font-medium"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />Pozor! {FLAG_LABEL.instruction_like}</strong>
      )}
      <blockquote className="rounded-e-lg border-s-2 border-primary/50 bg-hover/60 px-3 py-2 text-table">
        {t.source.excerpt}
        <footer className="mt-1 text-xs text-muted-foreground">{t.source.locator ?? t.source.rowIds.join(", ")}</footer>
      </blockquote>
      {t.flags
        .filter((f) => f !== "instruction_like")
        .map((f) => (
          <p key={f} className="text-xs text-muted-foreground">
            {FLAG_LABEL[f]}
          </p>
        ))}
      {history.length > 0 && (
        <details className="group text-table">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md py-1 font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"><History className="size-3.5" aria-hidden="true" />Historie ({history.length})</summary>
          <p className="mt-1 text-muted-foreground">Původní návrh · {summary(t, t.proposed)}</p>
          {history.map((e) => (
            <p key={e.sequence} className="tabular mt-1.5">
              {new Date(e.createdAt).toLocaleString("cs-CZ")} · {e.actor} · {actions[e.action]} {e.value && summary(t, e.value)}{" "}
              {e.note}
            </p>
          ))}
        </details>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!edit ? (
        <fieldset disabled={busy || active} className="flex flex-wrap gap-2" aria-label={TYPE_LABEL[t.type]}>
          {t.status === "proposed" || t.status === "changed" ? (
            <Button size="sm" onClick={() => decide("approve")}>Schválit</Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => decide("reopen")}>
              Znovu otevřít
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setEdit("correct")}>
            Opravit
          </Button>
          {t.status !== "rejected" && (
            <Button size="sm" variant="ghost" onClick={() => setEdit("reject")}>
              Zamítnout
            </Button>
          )}
        </fieldset>
      ) : (
        <form
          ref={formRef}
          onSubmit={(e) => {
            e.preventDefault();
            decide(edit, new FormData(e.currentTarget));
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setEdit(null);
              title.current?.focus();
            }
          }}
        >
          <fieldset
            disabled={busy || active}
            className="materialize grid min-w-0 gap-3 rounded-xl bg-hover/60 p-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {edit === "correct" && <RuleEditor term={t} items={data.items} />}
            <label className="col-span-full">
              Důvod {edit === "correct" ? "opravy" : "zamítnutí"}
              <textarea required name="note" maxLength={2000} className={field} />
            </label>
            <div className="col-span-full flex flex-wrap gap-2">
              <Button type="submit">{edit === "correct" ? "Uložit opravu" : "Potvrdit zamítnutí"}</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEdit(null);
                  title.current?.focus();
                }}
              >
                Zrušit
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </article>
  );
}
export function CommercialReview(props: Props) {
  const terms = props.data.terms;
  return (
    <section id="commercial" aria-labelledby="terms-heading" className="min-w-0 card scroll-mt-20 overflow-hidden">
      <SectionHeader
        as="h2"
        id="terms-heading"
        title={<>Obchodní podmínky <span className="tabular font-normal text-muted-foreground">({terms.length})</span></>}
        meta={terms.length ? "Do výpočtu vstupují jen schválené a opravené hodnoty." : "Dokument zatím nemá žádné návrhy podmínek."}
      />
      <div className="divide-y border-t empty:hidden">
        {terms.map((t) => (
          <Proposal key={t.id} term={t} {...props} />
        ))}
      </div>
    </section>
  );
}
