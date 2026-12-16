import { ChevronRight, CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { Status } from "@/components/status";
import { formatLocator } from "@/lib/format";
import type { ReviewedRecord } from "@/lib/review";
import type { FieldEvidence, Issue, LineItem } from "@/lib/uploads";

/** Exact decimal string → Czech display, without a float round-trip. "1850.000000" → "1 850,00". */
export function formatDecimal(value: string | null, minFraction = 0): string {
  if (value === null) return "—";
  const [integer, fraction = ""] = value.replace(/^-/, "").split(".");
  const trimmed = fraction.replace(/0+$/, "").padEnd(minFraction, "0");
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${value.startsWith("-") ? "−" : ""}${grouped}${trimmed ? `,${trimmed}` : ""}`;
}

const formatBasis = (quantity: string | null, unit: string | null) =>
  unit ? `${quantity && quantity.replace(/\.0+$/, "") !== "1" ? `${formatDecimal(quantity)} ` : ""}${unit}` : "";

export const FIELD_LABEL: Record<string, string> = {
  description: "Popis",
  manufacturer: "Výrobce",
  mpn: "Obj. číslo výrobce",
  supplier_code: "Kód dodavatele",
  ean: "EAN",
  quantity: "Množství",
  unit: "Jednotka",
  package_size: "Balení",
  unit_price: "Cena",
  price_unit: "Cena za",
  price_per_base_unit: "Cena za základní jednotku",
  total_price: "Celkem",
  currency: "Měna",
  vat: "DPH",
  price_includes_vat: "DPH",
  moq: "Minimální odběr",
  delivery_time: "Dodání",
  supplier_name: "Dodavatel v dokumentu",
  offer_date: "Datum nabídky",
  valid_until: "Platnost do",
  prices_vat: "DPH",
  payment_terms: "Platební podmínky",
  delivery_terms: "Dodací podmínky",
};

const KIND_LABEL: Record<FieldEvidence["kind"], string> = {
  extracted: "Z dokumentu",
  derived: "Vypočteno",
  inferred: "Odvozeno z kontextu",
};

export function ReviewLabel({ status }: { status: "ok" | "needs_review" }) {
  return status === "ok" ? (
    <Status icon={CircleCheck} tone="success">Bez nálezů</Status>
  ) : (
    <Status icon={CircleDashed} tone="warning">Ke kontrole</Status>
  );
}

/** Human review state of a record. The machine flag only says whether extraction found problems. */
export function ReviewStateLabel({ record }: { record: ReviewedRecord | undefined }) {
  if (!record) return null;
  if (record.approved) return <Status icon={CircleCheck} tone="success">Schváleno</Status>;
  if (record.blockers.length) return <Status icon={CircleAlert} tone="danger">Ke kontrole · Nutná oprava</Status>;
  return <Status icon={CircleDashed} tone="warning">Čeká na kontrolu</Status>;
}

export function IssueList({ issues }: { issues: Issue[] }) {
  if (!issues.length) return null;
  return (
    <ul className="mt-3 space-y-1 text-table leading-normal">
      {issues.map((issue, index) => (
        <li key={index} className={issue.severity === "error" ? "text-warning" : "text-muted-foreground"}>
          {issue.field ? `${FIELD_LABEL[issue.field] ?? issue.field}: ` : ""}
          {issue.message}
        </li>
      ))}
    </ul>
  );
}

/** Per-field provenance: where each value came from, as written, and how it was normalized. */
export function EvidenceList({ evidence }: { evidence: Record<string, FieldEvidence> }) {
  const entries = Object.entries(evidence);
  if (!entries.length) return null;
  return (
    <details className="group/evidence mt-3">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-table font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform duration-(--dur-hover) group-open/evidence:rotate-90" aria-hidden="true" />
        Zdrojové reference <span className="tabular font-normal">({entries.length})</span>
      </summary>
      <dl className="mt-3 grid gap-2">
        {entries.map(([field, item]) => (
          <div key={field} className="grid gap-1 rounded-lg bg-hover/60 p-3 text-xs sm:grid-cols-[12rem_minmax(0,1fr)]">
            <dt>
              <span className="font-medium">{FIELD_LABEL[field] ?? field}</span>
              <span className="block text-muted-foreground">{KIND_LABEL[item.kind]}</span>
            </dt>
            <dd className="wrap-anywhere">
              {item.locator && <span className="block font-medium">{formatLocator(item.locator)}</span>}
              {item.original !== null && <span className="block">Text v dokumentu: „{item.original}“</span>}
              {item.value !== null && item.value !== item.original && (
                <span className="block text-muted-foreground">Normalizováno: {item.value}</span>
              )}
              {item.note && <span className="block text-muted-foreground">{item.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function LineItemCard({ item, record, offerCurrency }: { item: LineItem; record?: ReviewedRecord; offerCurrency?: string | null }) {
  const identifiers = [
    item.manufacturer,
    item.mpn && `obj. č. ${item.mpn}`,
    item.supplierCode && `kód ${item.supplierCode}`,
    item.ean && `EAN ${item.ean}`,
  ].filter(Boolean);
  const currency = item.currency ?? offerCurrency ?? "";
  const basis = formatBasis(item.priceBasisQuantity, item.priceBasisUnit);
  const facts = [
    `Množství: ${item.quantity ? `${formatDecimal(item.quantity)} ${item.unit ?? item.unitRaw ?? ""}`.trim() : "neuvedeno"}`,
    item.unitRaw && !item.unit ? `Jednotka „${item.unitRaw}“ nerozpoznána` : null,
    item.packageSize && `Balení: ${formatDecimal(item.packageSize)} ${item.packageUnit ?? ""}`.trim(),
    `Celkem: ${item.totalPrice ? `${formatDecimal(item.totalPrice, 2)} ${currency}`.trim() : "neuvedeno"}`,
    `DPH: ${item.vatRate ? `${formatDecimal(item.vatRate)} %` : item.priceIncludesVat === "excl" ? "bez DPH" : item.priceIncludesVat === "incl" ? "včetně DPH" : "neuvedeno"}`,
    item.minimumOrderQuantity && `Min. odběr: ${formatDecimal(item.minimumOrderQuantity)}`,
    item.deliveryTimeText && `Dodání: ${item.deliveryTimeText}`,
  ].filter(Boolean);
  return (
    <article id={`item-${item.id}`} className="scroll-mt-20 card p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium wrap-anywhere">{item.description ?? "Položka bez popisu"}</h3>
          {identifiers.length > 0 && <p className="mt-1 text-table text-muted-foreground wrap-anywhere">{identifiers.join(" · ")}</p>}
        </div>
        <div className="text-end">
          <p className="tabular text-sm font-medium">
            {item.unitPrice ? `${formatDecimal(item.unitPrice, 2)} ${currency}${basis ? ` / ${basis}` : ""}` : "Cena neuvedena"}
          </p>
          {item.pricePerBaseUnit && item.priceBasisQuantity && Number(item.priceBasisQuantity) !== 1 && (
            <p className="tabular text-xs text-muted-foreground">
              = {formatDecimal(item.pricePerBaseUnit, 2)} {currency} / {item.priceBasisUnit} (vypočteno)
            </p>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        {record ? <ReviewStateLabel record={record} /> : <ReviewLabel status={item.reviewStatus} />}
        <p className="tabular text-xs leading-relaxed text-muted-foreground">{facts.join(" · ")}</p>
      </div>
      <IssueList issues={item.issues} />
      <EvidenceList evidence={item.evidence} />
    </article>
  );
}
