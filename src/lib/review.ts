import { compare, div, mul, within } from "../server/pipeline/numbers.ts";

/**
 * Human review of extracted values. Review events are append-only and never
 * edit machine rows. A decision is made against the machine value and source
 * evidence it saw (its "basis"). It keeps applying to later extraction runs of
 * the same document version only while that basis is unchanged; otherwise it is
 * reported as superseded and the field needs a new decision.
 */

export const ITEM_FIELDS = ["description", "manufacturer", "mpn", "supplierCode", "ean", "quantity", "unit", "packageSize", "packageUnit", "unitPrice", "priceBasisQuantity", "priceBasisUnit", "totalPrice", "currency", "vatRate", "priceIncludesVat", "minimumOrderQuantity", "deliveryTimeText", "deliveryDays"] as const;
export const OFFER_FIELDS = ["supplierNameText", "offerDate", "validUntil", "currency", "pricesIncludeVat", "paymentTerms", "deliveryTerms"] as const;
/** Field name → key in the row's `evidence` map, where they differ. */
export const EVIDENCE_FIELD: Record<string, string> = { supplierCode: "supplier_code", packageSize: "package_size", packageUnit: "package_size", unitPrice: "unit_price", priceBasisQuantity: "price_unit", priceBasisUnit: "price_unit", totalPrice: "total_price", vatRate: "vat", priceIncludesVat: "price_includes_vat", minimumOrderQuantity: "moq", deliveryTimeText: "delivery_time", deliveryDays: "delivery_time", supplierNameText: "supplier_name", offerDate: "offer_date", validUntil: "valid_until", pricesIncludeVat: "prices_vat", paymentTerms: "payment_terms", deliveryTerms: "delivery_terms" };

export interface ReviewEvent {
  target: string;
  field: string;
  value: string | null;
  action: "correct" | "approve" | "select_run";
  actor: string;
  createdAt: Date | string;
  runId: string;
  /** Machine value + evidence the decision was made against (see fieldBasis). Set by the server for events of other runs. */
  basis?: string | null;
}

export type FieldState = "missing" | "proposal" | "approved" | "corrected" | "changed";
export interface ReviewedField {
  machine: string | null;
  value: string | null;
  state: FieldState;
  approved: boolean;
  actor: string | null;
  reviewedAt: string | null;
  kind: string;
  /** True when the decision shown was made on an earlier run with identical evidence. */
  carried: boolean;
}
export interface ReviewedRecord {
  target: string;
  fields: Record<string, ReviewedField>;
  approved: boolean;
  bulkEligible: boolean;
  pricePerBaseUnit: string | null;
  blockers: string[];
  /** Fields whose earlier decision no longer applies because the source changed. */
  changed: string[];
}

type Machine = Record<string, unknown>;
type Evidence = { kind?: string; original?: string | null; cellId?: string | null };
const text = (value: unknown) => (value == null ? null : String(value));
const evidenceOf = (machine: Machine | undefined, field: string) => (machine?.evidence as Record<string, Evidence> | undefined)?.[EVIDENCE_FIELD[field] ?? field];

/** What a decision about `field` was based on: the machine value, the source text and the cited cell. */
export function fieldBasis(machine: Machine | undefined, field: string): string {
  const evidence = evidenceOf(machine, field);
  return JSON.stringify([text(machine?.[field]), evidence?.original ?? null, evidence?.cellId ?? null]);
}

/**
 * Events that apply to `runId`: its own, plus earlier runs' events whose basis
 * equals the current machine basis. Superseded events are returned separately.
 */
export function applicableEvents(events: ReviewEvent[], runId: string, machineFor: (target: string) => Machine | undefined) {
  const applied: (ReviewEvent & { carried: boolean })[] = [];
  const superseded: ReviewEvent[] = [];
  for (const event of events) {
    if (event.action === "select_run") continue;
    if (event.runId === runId) applied.push({ ...event, carried: false });
    else if (event.basis != null && event.basis === fieldBasis(machineFor(event.target), event.field)) applied.push({ ...event, carried: true });
    else superseded.push(event);
  }
  return { applied, superseded };
}

export function reviewedRecord(target: string, machine: Machine, events: (ReviewEvent & { carried?: boolean })[], superseded: ReviewEvent[] = []): ReviewedRecord {
  const names: readonly string[] = target === "offer" ? OFFER_FIELDS : ITEM_FIELDS;
  const own = events.filter((e) => e.target === target);
  // A correction anywhere in the record re-opens approvals given before it.
  const lastCorrection = own.findLastIndex((e) => e.action === "correct");
  const fields: Record<string, ReviewedField> = {};
  const changed: string[] = [];
  for (const field of names) {
    const decisions = own.filter((e) => e.field === field);
    const last = decisions.at(-1);
    const correction = decisions.findLast((e) => e.action === "correct");
    const machineValue = text(machine[field]);
    const value = correction ? correction.value : machineValue;
    const lostDecision = !last && superseded.some((e) => e.target === target && e.field === field);
    if (lostDecision) changed.push(field);
    fields[field] = {
      machine: machineValue,
      value,
      state: lostDecision ? "changed" : correction ? "corrected" : last ? "approved" : value === null ? "missing" : "proposal",
      approved: last?.action === "approve" && own.lastIndexOf(last) > lastCorrection,
      actor: last?.actor ?? null,
      reviewedAt: last ? new Date(last.createdAt).toISOString() : null,
      kind: correction ? "manual" : evidenceOf(machine, field)?.kind ?? (value === null ? "missing" : "inferred"),
      carried: !!last?.carried,
    };
  }
  const v = (f: string) => fields[f]?.value ?? null;
  const blockers: string[] = [];
  if (target !== "offer") {
    if (v("quantity") !== null && !v("unit")) blockers.push("unit");
    for (const f of ["description", "unitPrice", "priceBasisQuantity", "priceBasisUnit", "currency"]) if (!v(f)) blockers.push(f);
    const basis = v("priceBasisQuantity");
    if (basis && compare(basis, "0") <= 0) blockers.push("priceBasisQuantity");
    const [quantity, unitPrice, total] = [v("quantity"), v("unitPrice"), v("totalPrice")];
    if (basis && compare(basis, "0") > 0 && quantity && unitPrice && total && v("unit") && v("unit") === v("priceBasisUnit") && !within(div(mul(quantity, unitPrice), basis, 6), total, "0.05"))
      blockers.push("totalPrice");
  } else if (!v("currency")) blockers.push("currency");
  const issues = machine.issues as unknown[] | undefined;
  // Inferred values (price basis, VAT basis, currency) are financially material: they enter bulk
  // approval only after a person confirmed that specific assumption (see `inferredAssumptions`).
  const bulkEligible = blockers.length === 0 && !changed.length && !issues?.length && Object.values(fields).every((f) => f.value === null || f.kind === "extracted" || f.kind === "derived" || f.approved);
  const basis = v("priceBasisQuantity");
  return {
    target,
    fields,
    blockers,
    changed,
    bulkEligible,
    approved: blockers.length === 0 && Object.values(fields).every((f) => f.approved),
    pricePerBaseUnit: v("unitPrice") !== null && basis && compare(basis, "0") > 0 ? div(v("unitPrice")!, basis, 6) : null,
  };
}

/**
 * Document-wide assumptions the pipeline made, grouped so a reviewer can confirm
 * one of them deliberately (e.g. "prices are per the line's own unit: 1 ks" on
 * 40 rows) instead of approving each row. Fields sharing one piece of evidence
 * (price basis quantity and unit) are confirmed together. Records with a
 * blocker in the group are left out: they need a correction, not a confirmation.
 */
export function inferredAssumptions(records: ReviewedRecord[]) {
  const groups = new Map<string, { evidence: string; fields: string[]; value: string; targets: string[] }>();
  for (const record of records) {
    const byEvidence = new Map<string, string[]>();
    for (const [field, f] of Object.entries(record.fields))
      if (f.kind === "inferred" && !f.approved && f.state !== "changed" && f.value !== null) {
        const key = EVIDENCE_FIELD[field] ?? field;
        byEvidence.set(key, [...(byEvidence.get(key) ?? []), field]);
      }
    for (const [evidence, fields] of byEvidence) {
      if (fields.some((f) => record.blockers.includes(f))) continue;
      const value = fields.map((f) => record.fields[f].value).join(" ");
      const key = JSON.stringify([record.target === "offer", evidence, fields, value]);
      const group = groups.get(key) ?? { evidence, fields, value, targets: [] };
      group.targets.push(record.target);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}
