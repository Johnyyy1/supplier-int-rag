import type { Fact, FinancialSemantics, Language, ValueKind } from "../../lib/copilot/types.ts";
import { compare } from "../pipeline/numbers.ts";
import type { ComparisonMeta } from "./facts.ts";

/**
 * Deterministic reading of what a money question asks for, so that a value a
 * tool calculated correctly for a different question (another scope, supplier
 * limit, quantity, snapshot or VAT basis) is not displayed as its answer.
 *
 * It recognizes a fixed set of Czech and English phrasings. When it does not
 * recognize a question, `target` is null and only grounding is checked (the
 * behavior before M5.1.1). When it recognizes a money question but cannot tell
 * which line, supplier or quantity is meant, it asks instead of guessing.
 * It decides what may be shown, never what is true: values still come only
 * from tool results.
 */

export type Target =
  | "optimized_total" // cheapest purchase of the whole request, under the stated constraints
  | "supplier_total" // what buying everything from one (named or best) supplier costs
  | "line_price" // price of one request line (product), optionally at one supplier
  | "delivery" // delivery cost
  | "historical_value" // a value from an earlier comparison
  | "historical_change" // the change between an earlier and the current comparison
  | "savings"
  | "payment_discount"; // early-payment discount: no tool calculates it

export interface FinancialIntent {
  target: Target | null;
  constraints: { maxSuppliers: number | null; excludeSupplierIds: string[]; quantityOverrides: { requestLineId: string; quantity: string }[] };
  /** Suppliers the question is about (not the excluded ones). */
  supplierIds: string[];
  /** Request lines the question names. */
  requestLineIds: string[];
  vat: "net" | "gross" | null;
  /** No tool value answers it, so no amount may be shown. */
  unanswerable: { reason: "forecast" | "unknown_product"; detail: string } | null;
  /** The money interpretation depends on something the question leaves open. */
  clarification: { question: string; options: string[] } | null;
  /** Suppliers in the comparison (a limit at or above it constrains nothing). */
  supplierCount: number;
}

export interface Reference { supplierId: string; supplierName: string }

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (re: string) => new RegExp(`(?<![a-z0-9])(?:${re})`);

const MONEY = words("nejlevn|nejdraz|nejniz|kolik|cen[auyeo]?\\b|stoj|stal|stat\\b|zaplat|naklad|celk|levn|draz|usetr|uspor|total|price|cost|cheap|expensive|how much|spend|sav(e|ing)");
const FORECAST = words("prist\\w* rok|budouc|bud(e|ou) vyvijet|vyvoj cen|predpoved|forecast|next year|in the future|will (the )?prices");
const HISTORICAL = words("predchoz|minul|drive\\b|drivejs|puvodn|previous|earlier|prior|last comparison");
const CHANGE = words("zmen|rozdil|zdrazil|zlevnil|narust|change|differ|increase|decrease|more expensive|cheaper than");
const SAVINGS = words("usetr|uspor|saving|save");
const DISCOUNT = words("skont|early payment|sleva za (vcasnou|rychlou) platbu");
const DELIVERY = words("doprav|delivery|shipping|postovn");
const TOTAL = words("celk|cel[yeyou] nakup|total|whole|everything|vsechno|vse\\b");
const OPTIMIZED = words("kombinac|rozdel|split|optim|variant|allocation|combination|minimaliz");
const SUPERLATIVE = words("nejlevn|nejniz|lowest|cheapest|minim");
const WHICH_SUPPLIER = words("ktery dodavatel|kteri dodavatel|which supplier|who offers|who is|kdo nabizi|kdo je");
const GROSS = words("s dph|vcetne dph|vc\\.? ?dph|vcetne dane|gross|incl\\w*\\.? vat|including vat|with vat");
const NET = words("bez dph|excl\\w*\\.? vat|excluding vat|without vat|\\bnet\\b");
const WHY = words("proc|why");
const EXCLUDE = words("vyrad|vylouc|vynech|exclud|without|bez(?![a-z])|krome|vyjma|except|not buy|nekupovat|nenakupovat");
const NUMBER_WORD: Record<string, number> = { jeden: 1, jednoho: 1, jednim: 1, one: 1, single: 1, "1": 1, dva: 2, dve: 2, dvou: 2, dvema: 2, two: 2, tri: 3, trech: 3, trem: 3, tremi: 3, three: 3, ctyri: 4, ctyr: 4, ctyrech: 4, four: 4 };
const MAX = /(?<![a-z])(?:max\w*|nejvyse|nanejvys|at most|up to|no more than)\s+(?:u\s+|od\s+|s\s+|from\s+)?(\d+|[a-z]+)\s+(?:\w+\s+)?(?:dodavatel|supplier)/;
const ONLY_ONE = /(?<![a-z])(?:(?:jen|pouze|only)\s+(?:u\s+|od\s+|from\s+)?(?:jednoho|jednim|one|1)\s+(?:dodavatel|supplier)|single supplier|jedineho dodavatele)/;
// A quantity: digits not glued to letters, digits, hyphens or slashes (B16, 3x2,5 and ids are not quantities), with an optional unit.
const QUANTITY = /(?<![\p{L}\p{N}_\-/.,])(\d+(?:[.,]\d+)?)(?![\p{L}\p{N}_\-/]|[.,]\d)\s*(ks|kus\w*|pcs|pieces?|units?|m|metr\w*|meters?)?(?![\p{L}])/gu;
const NOT_QUANTITY = /^\s*(?:dn|den|day|%|proc|percent|dodavatel|supplier|let|rok|year|mesic|month|kc|czk|eur|usd|€|x)/;
const ORDER_WORDS = words("objedn|order|koupi|nakoupi|buy|bude|budeme|potreb|need|jich|misto|instead");
const IDENTIFIER = /(?<![a-z0-9])([a-z]{1,4}\d{1,4}(?:\/\d+)?)(?![a-z0-9])/g;
const UNIT_TOKEN = /^(mm|cm|m|km|kv|kw|w|v|a)\d/; // mm2, kV1 are units, not product codes
const UNITS: Record<string, string> = { ks: "ks", pcs: "ks", piece: "ks", pieces: "ks", unit: "ks", units: "ks", m: "m", meter: "m", meters: "m" };
const unitOf = (u: string | undefined) => (!u ? null : UNITS[u] ?? (u.startsWith("kus") ? "ks" : u.startsWith("metr") ? "m" : null));

const T = {
  cs: {
    exclude: "Kterého dodavatele mám vyloučit? Uveďte prosím jeho název.",
    line: (q: string) => `Ke které položce požadavku patří množství ${q}?`,
    previous: (d: string, cur: string, unit: string, prev: string) => `Požadavek má u položky „${d}“ množství ${cur} ${unit}, ne ${prev}. Které množství mám použít?`,
    unit: (d: string, unit: string) => `Položka „${d}“ se nakupuje v jednotce ${unit}. Upřesněte prosím množství v této jednotce.`,
    several: "Upřesněte prosím jedno nové množství a položku, ke které patří.",
    forecast: "Budoucí vývoj cen aplikace nepředpovídá; pracuje jen s uloženými nabídkami.",
    product: (id: string) => `Produkt „${id.toUpperCase()}“ v tomto nákupním požadavku není.`,
  },
  en: {
    exclude: "Which supplier should I exclude? Please name it.",
    line: (q: string) => `Which request line does the quantity ${q} belong to?`,
    previous: (d: string, cur: string, unit: string, prev: string) => `The request has ${cur} ${unit} for "${d}", not ${prev}. Which quantity should I use?`,
    unit: (d: string, unit: string) => `"${d}" is bought in ${unit}. Please state the quantity in that unit.`,
    several: "Please state one new quantity and the line it belongs to.",
    forecast: "The application does not forecast prices; it works only with stored offers.",
    product: (id: string) => `Product "${id.toUpperCase()}" is not in this procurement request.`,
  },
};

/** Supplier names as a buyer writes them: the full name, or an all-caps first word (ELMAT, OEZ). "Kabely" alone is a common word, not a supplier. */
function supplierAliases(name: string) {
  const first = name.trim().split(/\s+/)[0];
  return [fold(name.trim()), ...(/^\p{Lu}{2,}$/u.test(first) ? [fold(first)] : [])];
}

/** Words that name a request line: the stem of its first word and its codes (B16/1, CYKY, Tango). */
function lineAliases(description: string) {
  const tokens = fold(description).split(/[\s,]+/).filter(Boolean);
  return [tokens[0].slice(0, 5), ...tokens.slice(1).filter((t) => t.length >= 4 || (/\d/.test(t) && /[a-z]/.test(t)))];
}

const positionOf = (text: string, alias: string) => {
  const m = new RegExp(`(?<![a-z0-9])${alias.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`).exec(text);
  return m ? m.index : -1;
};

export function resolveIntent(question: string, language: Language, meta: ComparisonMeta | null, reference?: Reference | null): FinancialIntent {
  const t = T[language];
  const raw = fold(question);
  const intent: FinancialIntent = {
    target: null, constraints: { maxSuppliers: null, excludeSupplierIds: [], quantityOverrides: [] }, supplierIds: [], requestLineIds: [],
    vat: GROSS.test(raw) ? "gross" : NET.test(raw) ? "net" : null, unanswerable: null, clarification: null, supplierCount: meta?.suppliers.size ?? 0,
  };
  // "bez DPH" is a VAT basis, not a supplier exclusion.
  const f = raw.replace(GROSS, " ").replace(NET, " ");
  const money = MONEY.test(f);
  const ask = (question: string, options: string[] = []) => ({ ...intent, clarification: { question, options } });

  if (FORECAST.test(f)) return { ...intent, target: money ? "optimized_total" : null, unanswerable: { reason: "forecast", detail: t.forecast } };

  // Suppliers by position: the ones after an exclusion word are excluded, the others are what the question is about.
  const excludeAt = !WHY.test(f) ? (EXCLUDE.exec(f)?.index ?? -1) : -1;
  const mentioned = [...(meta?.suppliers ?? [])].flatMap(([id, name]) => {
    const at = Math.max(...supplierAliases(name).map((a) => positionOf(f, a)));
    return at >= 0 ? [{ id, at }] : [];
  });
  const excluded = excludeAt >= 0 ? mentioned.filter((s) => s.at > excludeAt).map((s) => s.id) : [];
  intent.supplierIds = mentioned.filter((s) => !excluded.includes(s.id)).map((s) => s.id);
  if (excludeAt >= 0) {
    const ids = [...new Set([...excluded, ...(reference ? [reference.supplierId] : [])])];
    if (ids.length) intent.constraints.excludeSupplierIds = ids;
    else if (/dodavatel|supplier/.test(f.slice(excludeAt))) return ask(t.exclude);
  }

  const lines = [...(meta?.lines ?? [])];
  intent.requestLineIds = lines.filter(([, l]) => lineAliases(l.description).some((a) => positionOf(f, a) >= 0)).map(([id]) => id);
  for (const m of f.matchAll(IDENTIFIER))
    if (meta && !UNIT_TOKEN.test(m[1]) && !lines.some(([, l]) => fold(l.description).split(/[\s,]+/).some((token) => token.startsWith(m[1]))))
      return { ...intent, target: money ? "line_price" : null, unanswerable: { reason: "unknown_product", detail: t.product(m[1]) } };

  const max = f.match(MAX)?.[1];
  if (max && NUMBER_WORD[max] !== undefined) intent.constraints.maxSuppliers = NUMBER_WORD[max];
  else if (/^\d+$/.test(max ?? "")) intent.constraints.maxSuppliers = Number(max);
  else if (ONLY_ONE.test(f)) intent.constraints.maxSuppliers = 1;

  // Quantity changes: a number with a unit or an ordering verb, on a line the question names (or the only line in that unit).
  if (money && meta) {
    const found = [...f.matchAll(QUANTITY)].filter((m) => !NOT_QUANTITY.test(f.slice(m.index + m[0].length)) && !(f.match(MAX)?.[0] ?? "").includes(m[0].trim()));
    const previous = found.filter((m) => /(?:misto|instead of)\s*$/.test(f.slice(0, m.index)));
    const proposed = found.filter((m) => !previous.includes(m) && (m[2] || ORDER_WORDS.test(f)));
    if (proposed.length > 1 || previous.length > 1) return ask(t.several);
    if (proposed.length === 1) {
      const [, value, unitText] = proposed[0];
      const quantity = value.replace(",", ".");
      const unit = unitOf(unitText);
      const candidates = intent.requestLineIds.length ? intent.requestLineIds : lines.filter(([, l]) => !unit || l.unit === unit).map(([id]) => id);
      if (candidates.length !== 1) return ask(t.line(`${value}${unitText ? ` ${unitText}` : ""}`), lines.map(([, l]) => l.description));
      const line = meta.lines.get(candidates[0])!;
      if (unit && unit !== line.unit) return ask(t.unit(line.description, line.unit));
      const old = previous[0]?.[1].replace(",", ".");
      if (old !== undefined && compare(old, line.quantity) !== 0) return ask(t.previous(line.description, line.quantity, line.unit, previous[0][1]), [`${line.quantity} ${line.unit}`, `${value} ${line.unit}`]);
      intent.constraints.quantityOverrides = [{ requestLineId: candidates[0], quantity }];
    }
  }

  const c = intent.constraints;
  const constrained = c.maxSuppliers !== null || c.excludeSupplierIds.length > 0 || c.quantityOverrides.length > 0;
  intent.target =
    DISCOUNT.test(f) ? "payment_discount"
    : HISTORICAL.test(f) && CHANGE.test(f) ? "historical_change"
    : HISTORICAL.test(f) && money ? "historical_value"
    : SAVINGS.test(f) ? "savings"
    : DELIVERY.test(f) && money && !TOTAL.test(f) ? "delivery"
    : constrained || (money && OPTIMIZED.test(f)) ? "optimized_total"
    : money && intent.requestLineIds.length && !TOTAL.test(f) ? "line_price"
    : money && (WHICH_SUPPLIER.test(f) || intent.supplierIds.length) ? "supplier_total"
    : money && SUPERLATIVE.test(f) ? "optimized_total"
    : null;
  return intent;
}

const ALLOWED: Record<Target, ValueKind[]> = {
  optimized_total: ["optimized_total", "conditional_total", "lower_bound", "cost_component", "line_total"],
  supplier_total: ["supplier_total", "partial_supplier_subtotal", "lower_bound", "cost_component", "optimized_total", "conditional_total", "line_total"],
  line_price: ["unit_price", "line_total"],
  delivery: ["cost_component"],
  historical_value: ["historical_total", "line_total", "unit_price", "cost_component"],
  historical_change: ["difference", "historical_total", "optimized_total", "line_total"],
  savings: ["absolute_savings", "percentage_savings", "optimized_total", "supplier_total", "conditional_total"],
  payment_discount: [],
};
/** Kinds that state what the whole purchase costs; a total question answered without one is at most partial. */
export const COMPLETE_TOTALS: ValueKind[] = ["supplier_total", "optimized_total"];

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Why a fact does not answer the question as asked, or null when it may be shown. */
export function mismatch(intent: FinancialIntent | null, fact: Fact): string | null {
  if (!intent || !["money", "unit_price", "percent"].includes(fact.kind)) return null;
  if (intent.unanswerable) return intent.unanswerable.reason;
  if (!intent.target) return null;
  const s = fact.semantics;
  if (!s) return "no_semantics";
  if (intent.vat && s.vat !== intent.vat) return "vat_basis";
  const target = intent.target;
  const historical = target === "historical_value" || target === "historical_change";
  if (s.snapshot === "historical" && !historical) return "historical_snapshot";
  if (target === "historical_value" && s.snapshot !== "historical") return "current_snapshot";
  if (!ALLOWED[target].includes(s.valueKind)) return "value_kind";
  if (target === "delivery" && s.component !== "delivery") return "value_kind";
  // A change is stated by the snapshot comparison itself, not by a current value from elsewhere.
  if (target === "historical_change" && s.valueKind !== "difference" && fact.tool !== "compareSnapshots") return "value_kind";
  // Named suppliers narrow what a value may cover; for an optimized purchase they are context (exclusions are constraints).
  if (target !== "optimized_total" && intent.supplierIds.length && !(s.supplierIds.length && s.supplierIds.every((id) => intent.supplierIds.includes(id)))) return "supplier";
  // "Which supplier is cheapest?" is about a complete purchase: a partial sum or a lower bound cannot answer it.
  if (target === "supplier_total" && !intent.supplierIds.length && (s.valueKind === "partial_supplier_subtotal" || s.valueKind === "lower_bound")) return "value_kind";
  if ((target === "line_price" || target === "historical_value") && intent.requestLineIds.length && !(s.requestLineId && intent.requestLineIds.includes(s.requestLineId))) return "line";
  if (target === "supplier_total" && s.constraints && s.constraints.maxSuppliers !== 1 && s.constraints.onlySupplierIds?.length !== 1) return "constraints";
  if (target === "optimized_total") return constraintMismatch(intent, s);
  return null;
}

/**
 * A scenario value answers a constrained question when it was calculated under
 * the same constraints, or under looser ones while its verified optimal
 * allocation already satisfies them (the optimum of a larger feasible set that
 * lies inside the smaller one is also its optimum). Quantities must match exactly.
 */
function constraintMismatch(intent: FinancialIntent, s: FinancialSemantics): string | null {
  const want = intent.constraints;
  const has = s.constraints;
  if (!has) return "not_a_scenario";
  const overrides = (list: { requestLineId: string; quantity: string }[]) => list.map((o) => `${o.requestLineId}:${o.quantity}`);
  const sameQuantities = want.quantityOverrides.length === has.quantityOverrides.length
    && want.quantityOverrides.every((o) => has.quantityOverrides.some((h) => h.requestLineId === o.requestLineId && compare(h.quantity, o.quantity) === 0));
  if (!sameQuantities) return `quantity (${overrides(has.quantityOverrides).join(",") || "requested"} vs ${overrides(want.quantityOverrides).join(",") || "requested"})`;
  if (has.onlySupplierIds) return "constraints";
  const limit = (n: number | null) => (n === null || (intent.supplierCount > 0 && n >= intent.supplierCount) ? null : n);
  const [n, hn] = [limit(want.maxSuppliers), limit(has.maxSuppliers)];
  if (hn === n && sameSet(has.excludeSupplierIds, want.excludeSupplierIds)) return null;
  const looser = (hn === null || (n !== null && hn >= n)) && has.excludeSupplierIds.every((id) => want.excludeSupplierIds.includes(id));
  const satisfies = (n === null || s.supplierIds.length <= n) && !s.supplierIds.some((id) => want.excludeSupplierIds.includes(id));
  return looser && satisfies && s.optimality === "optimal" && s.calculation === "verified" ? null : "constraints";
}

/** The intent as the model sees it in the trusted application context. */
export function intentForModel(intent: FinancialIntent, meta: ComparisonMeta | null) {
  if (!intent.target && !intent.unanswerable) return null;
  const name = (id: string) => meta?.suppliers.get(id) ?? id;
  return {
    target: intent.target, vat: intent.vat, unanswerable: intent.unanswerable?.detail ?? null,
    suppliers: intent.supplierIds.map((id) => ({ id, name: name(id) })), requestLineIds: intent.requestLineIds,
    constraints: { ...intent.constraints, excludeSuppliers: intent.constraints.excludeSupplierIds.map((id) => ({ id, name: name(id) })) },
    note: "Resolved by the application from the question. Amounts that do not match this target and these constraints are removed before display.",
  };
}
