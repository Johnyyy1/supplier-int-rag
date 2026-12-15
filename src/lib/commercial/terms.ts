import { z } from "zod";

/**
 * Commercial terms (M2.2): what a supplier document says about delivery,
 * fees, minimums, discounts, VAT, payment, dates, availability and
 * restrictions, as bounded typed rules with source evidence.
 *
 * A rule is data, never code: every value is a validated decimal, date,
 * enum or verbatim text. Nothing extracted from a document is ever
 * evaluated as an expression. The procurement engine interprets approved
 * rules deterministically (see `resolve.ts`); anything it cannot interpret
 * stays visible as an unresolved condition.
 */

export const TERM_TYPES = [
  "delivery_fee", "free_delivery_threshold", "minimum_order_value", "minimum_order_quantity", "packaging_requirement",
  "handling_fee", "order_fee", "quantity_discount", "volume_discount", "vat_treatment", "payment_terms",
  "early_payment_discount", "delivery_date", "lead_time", "availability", "stock_limitation", "offer_validity",
  "geographic_restriction", "product_exclusion", "supplier_condition",
] as const;
export type TermType = (typeof TERM_TYPES)[number];

export const SCOPE_LEVELS = ["supplier", "offer", "order", "shipment", "category", "product", "region"] as const;
export type ScopeLevel = (typeof SCOPE_LEVELS)[number];

const CURRENCY = z.enum(["CZK", "EUR", "USD", "PLN", "GBP"]);
const UNIT = z.enum(["ks", "m", "kg", "bal"]);
/** Plain non-negative decimal. No signs, exponents, operators or spaces: a rule value can never be an expression. */
export const DecimalValue = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
const Percent = DecimalValue.refine((v) => Number(v) > 0 && Number(v) < 100, "percent must be between 0 and 100");
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "invalid date");
const Days = z.number().int().min(0).max(3650);

export const Money = z.object({ amount: DecimalValue, currency: CURRENCY.nullable(), vat: z.enum(["excl", "incl"]).nullable() }).strict();
export type Money = z.infer<typeof Money>;

export const Rule = z.discriminatedUnion("kind", [
  /** A fixed charge. `below`: it applies only to orders whose goods value is below this amount (e.g. "jinak 350 Kč"). */
  z.object({ kind: z.literal("charge"), amount: Money, below: Money.nullable() }).strict(),
  /** Order goods value at which something starts: "gte" (od, from, at least) or "gt" (nad, over, above). */
  z.object({ kind: z.literal("threshold"), amount: Money, comparator: z.enum(["gte", "gt"]) }).strict(),
  z.object({ kind: z.literal("quantity"), quantity: DecimalValue, unit: UNIT.nullable() }).strict(),
  /** A percentage discount from a quantity (per line) or from an order value. */
  z.object({ kind: z.literal("discount"), percent: Percent, fromQuantity: z.object({ quantity: DecimalValue, unit: UNIT.nullable() }).strict().nullable(), fromAmount: Money.nullable() }).strict(),
  z.object({ kind: z.literal("days"), days: Days, dayKind: z.enum(["calendar", "business"]) }).strict(),
  z.object({ kind: z.literal("early_payment"), percent: Percent, withinDays: Days }).strict(),
  z.object({ kind: z.literal("vat"), vat: z.enum(["excl", "incl"]), rate: DecimalValue.nullable() }).strict(),
  z.object({ kind: z.literal("date"), date: IsoDate }).strict(),
  /** Explicitly none: "bez minimální objednávky", "doprava vždy 500 Kč" (no free-delivery threshold). Unlike a missing value, this is a known fact. */
  z.object({ kind: z.literal("none") }).strict(),
  z.object({ kind: z.literal("availability"), status: z.enum(["in_stock", "limited", "on_request", "out_of_stock"]), quantity: DecimalValue.nullable(), unit: UNIT.nullable() }).strict(),
  /**
   * A condition kept as text. Extraction always proposes `unresolved`; a
   * reviewer may state that it does not limit this purchase (`no_effect`).
   */
  z.object({ kind: z.literal("text"), effect: z.enum(["unresolved", "no_effect"]) }).strict(),
]);
export type Rule = z.infer<typeof Rule>;
export type RuleKind = Rule["kind"];

/** Which rule shapes a type may take. Anything else is refused at the trust boundary. */
export const TYPE_RULES: Record<TermType, readonly RuleKind[]> = {
  delivery_fee: ["charge", "text"],
  free_delivery_threshold: ["threshold", "none", "text"],
  minimum_order_value: ["threshold", "none", "text"],
  minimum_order_quantity: ["quantity", "text"],
  packaging_requirement: ["quantity", "text"],
  handling_fee: ["charge", "none", "text"],
  order_fee: ["charge", "none", "text"],
  quantity_discount: ["discount", "text"],
  volume_discount: ["discount", "text"],
  vat_treatment: ["vat", "text"],
  payment_terms: ["days", "text"],
  early_payment_discount: ["early_payment", "text"],
  delivery_date: ["date", "text"],
  lead_time: ["days", "text"],
  availability: ["availability", "text"],
  stock_limitation: ["availability", "text"],
  offer_validity: ["date", "text"],
  geographic_restriction: ["text"],
  product_exclusion: ["text"],
  supplier_condition: ["text"],
};

export const Scope = z.object({
  level: z.enum(SCOPE_LEVELS),
  /** Parsed row of the offer line a product-scoped term applies to. */
  sourceRowId: z.string().regex(/^r\d+$/).nullable(),
  /** Verbatim text naming the product, category or region, when the document gives one. */
  text: z.string().max(300).nullable(),
}).strict();
export type Scope = z.infer<typeof Scope>;

export const Validity = z.object({ from: IsoDate.nullable(), until: IsoDate.nullable() }).strict();
export type Validity = z.infer<typeof Validity>;

/** The part of a term a reviewer may correct. Corrections pass the same validation as extraction. */
export const TermValue = z.object({ rule: Rule, scope: Scope, validity: Validity }).strict()
  .superRefine((v, ctx) => {
    if (v.validity.from && v.validity.until && v.validity.from > v.validity.until) ctx.addIssue({ code: "custom", message: "validity starts after it ends" });
    if (v.scope.level === "product" && !v.scope.sourceRowId && !v.scope.text) ctx.addIssue({ code: "custom", message: "a product scope needs a row or text" });
  });
export type TermValue = z.infer<typeof TermValue>;

export const FLAGS = [
  "currency_inferred", "vat_inferred", "comparator_strict", "exception_present", "ambiguous_number", "range_upper_bound",
  "relative_date", "not_structured", "model_interpretation", "unit_unknown", "instruction_like",
] as const;
export type Flag = (typeof FLAGS)[number];

export interface TermSource {
  /** Parsed cells the term was read from (ids such as r12c3). */
  cellIds: string[];
  rowIds: string[];
  /** Human-readable location ("Strana 1, řádek 14", "List Podmínky, B3"). */
  locator: string | null;
  /** Verbatim text of the clause, from the document. */
  excerpt: string;
  /** Verbatim text the value was read from, e.g. "10 000 Kč bez DPH". */
  value: string;
}

/** One proposed commercial fact. `key` is stable across re-extraction of the same document version. */
export interface TermProposal extends TermValue {
  key: string;
  type: TermType;
  source: TermSource;
  method: "deterministic" | "model";
  flags: Flag[];
}

export const TERM_STATUSES = ["proposed", "approved", "corrected", "rejected", "changed"] as const;
export type TermStatus = (typeof TERM_STATUSES)[number];
/** Approved and corrected terms are facts. Proposed and changed terms wait for a person. Rejected terms are ignored. */
export const isFact = (status: TermStatus) => status === "approved" || status === "corrected";

/** A term as stored for one extraction run, with its review state. */
export interface StoredTerm extends TermProposal {
  id: string;
  documentVersionId: string;
  documentId: string;
  supplierId: string;
  runId: string;
  status: TermStatus;
  /** Machine proposal; differs from the top-level value when corrected. */
  proposed: TermValue;
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
  /** Hash of what a reviewer judges; a decision applies only while it is unchanged. */
  basis: string;
}

export const TYPE_LABEL: Record<TermType, string> = {
  delivery_fee: "Doprava",
  free_delivery_threshold: "Doprava zdarma od",
  minimum_order_value: "Minimální hodnota objednávky",
  minimum_order_quantity: "Minimální odběr",
  packaging_requirement: "Násobky balení",
  handling_fee: "Manipulační poplatek",
  order_fee: "Poplatek za objednávku",
  quantity_discount: "Množstevní sleva",
  volume_discount: "Objemová sleva",
  vat_treatment: "DPH",
  payment_terms: "Splatnost",
  early_payment_discount: "Skonto",
  delivery_date: "Datum dodání",
  lead_time: "Dodací lhůta",
  availability: "Dostupnost",
  stock_limitation: "Omezení zásob",
  offer_validity: "Platnost nabídky",
  geographic_restriction: "Územní omezení",
  product_exclusion: "Výjimka pro produkty",
  supplier_condition: "Jiná podmínka",
};

export const SCOPE_LABEL: Record<ScopeLevel, string> = {
  supplier: "Celý dodavatel", offer: "Tato nabídka", order: "Objednávka", shipment: "Zásilka", category: "Kategorie", product: "Produkt", region: "Oblast",
};

export const STATUS_LABEL: Record<TermStatus, string> = {
  proposed: "Ke kontrole", approved: "Schváleno", corrected: "Opraveno", rejected: "Zamítnuto", changed: "Zdroj se změnil",
};

export const FLAG_LABEL: Record<Flag, string> = {
  currency_inferred: "Měna převzata z hlavičky nabídky",
  vat_inferred: "DPH převzato z hlavičky nabídky",
  comparator_strict: "„nad“: platí až od částky vyšší než uvedená",
  exception_present: "Text obsahuje výjimku",
  ambiguous_number: "Nejednoznačné číslo",
  range_upper_bound: "Rozpětí: použita horní mez",
  relative_date: "Relativní datum",
  not_structured: "Nepodařilo se převést na pravidlo",
  model_interpretation: "Výklad navrhl model",
  unit_unknown: "Jednotka neuvedena",
  instruction_like: "Text obsahuje pokyny (možná manipulace); posuďte zvlášť pečlivě",
};

const fmt = (v: string) => v.replace(".", ",");
const money = (m: Money) => `${fmt(m.amount)}${m.currency ? ` ${m.currency}` : ""}${m.vat ? (m.vat === "excl" ? " bez DPH" : " s DPH") : ""}`;

/** Short Czech rendering of a rule for lists and evidence. */
export function describeRule(type: TermType, rule: Rule): string {
  switch (rule.kind) {
    case "charge": return `${money(rule.amount)}${rule.below ? ` při objednávce pod ${money(rule.below)}` : ""}`;
    case "threshold": return `${rule.comparator === "gt" ? "nad" : "od"} ${money(rule.amount)}`;
    case "quantity": return `${type === "packaging_requirement" ? "po násobcích " : ""}${fmt(rule.quantity)}${rule.unit ? ` ${rule.unit}` : ""}`;
    case "discount": return `${fmt(rule.percent)} %${rule.fromQuantity ? ` od ${fmt(rule.fromQuantity.quantity)}${rule.fromQuantity.unit ? ` ${rule.fromQuantity.unit}` : ""}` : ""}${rule.fromAmount ? ` od ${money(rule.fromAmount)}` : ""}`;
    case "days": return `${rule.days} ${rule.dayKind === "business" ? "pracovních dní" : "dní"}`;
    case "early_payment": return `${fmt(rule.percent)} % při platbě do ${rule.withinDays} dní`;
    case "vat": return `${rule.vat === "excl" ? "bez DPH" : "s DPH"}${rule.rate ? ` (${fmt(rule.rate)} %)` : ""}`;
    case "date": return rule.date;
    case "availability": return `${{ in_stock: "skladem", limited: "omezené množství", on_request: "na dotaz", out_of_stock: "není skladem" }[rule.status]}${rule.quantity ? ` ${fmt(rule.quantity)}${rule.unit ? ` ${rule.unit}` : ""}` : ""}`;
    case "none": return "výslovně žádná";
    case "text": return rule.effect === "no_effect" ? "Bez vlivu na tento nákup (posouzeno)" : "Nevyřešená podmínka";
  }
}

/** Validates a full value for a type. Returns a readable error, or null. */
export function checkTermValue(type: TermType, value: unknown): { ok: true; value: TermValue } | { ok: false; error: string } {
  const parsed = TermValue.safeParse(value);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid term" };
  if (!TYPE_RULES[type].includes(parsed.data.rule.kind)) return { ok: false, error: `${type} cannot be a ${parsed.data.rule.kind} rule` };
  return { ok: true, value: parsed.data };
}
