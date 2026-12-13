import { createHash } from "node:crypto";

/**
 * Deterministic product identity rules. No model is involved: similarity from
 * retrieval only proposes candidates; this module decides whether evidence
 * establishes equivalence. Change POLICY whenever a rule changes.
 */
export const POLICY = "identity@2026-12-13.3";
export const REPRESENTATION_VERSION = "supplier-product@2026-12-13.1";

/** Identity-relevant fields of a supplier's product, as reviewed. `trusted` = human-approved or read from a cited cell without issues. */
export interface ProductInput {
  supplierId: string;
  description: string;
  manufacturer?: string | null;
  mpn?: string | null;
  ean?: string | null;
  supplierCode?: string | null;
  /** Package content as stated by the offer, e.g. "100 m", "50 ks". Commercial, not identity. */
  packaging?: string | null;
  trusted: Partial<Record<"description" | "manufacturer" | "mpn" | "ean", boolean>>;
}

export interface Attribute { value: string; trusted: boolean; source: "description" | "field" }
export interface NormalizedProduct {
  text: string;
  category: string;
  attributes: Record<string, Attribute>;
  /** Exact-match keys: gtin:… and mpn:MANUFACTURER:MPN. */
  keys: string[];
}

export function normalize(value: string) {
  return value.normalize("NFKC").replace(/[Øø⌀]/g, " prumer ").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/[×✕]/g, "x").replace(/(\d),(?=\d)/g, "$1.").replace(/(\d)\s*x\s*(?=\d)/g, "$1x")
    .replace(/(\d)\s*(mm2|mm²)/g, "$1 ").replace(/[^a-z0-9.x/+\-]+/g, " ").replace(/\s+/g, " ").trim();
}

const LEGAL = /\b(s ?r ?o|spol|a ?s|gmbh|ag|ltd|inc|llc|sa|se|co|kg|corp|company)\b/g;
/** "OEZ s.r.o." and "oez" are the same manufacturer; legal forms and punctuation do not identify. */
export const manufacturerKey = (value: string) => normalize(value).replace(/[.\-/+]/g, " ").replace(LEGAL, "").replace(/\s+/g, "").toUpperCase();
/** Part numbers keep leading zeros; separators are formatting ("LTN-16B-1" = "LTN16B1"). */
export const mpnKey = (value: string) => value.normalize("NFKC").toUpperCase().replace(/[\s\-_./]/g, "");

export function validGtin(value: string) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value) || /^0+$/.test(value)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop()!;
  return (10 - (digits.reverse().reduce((sum, n, i) => sum + n * (i % 2 ? 1 : 3), 0) % 10)) % 10 === check;
}
/** GTIN-8/12/13/14 compared as GTIN-14. */
export const gtinKey = (value: string) => value.replace(/\s/g, "").padStart(14, "0");

const COLORS: [RegExp, string][] = [[/\b(bil[aeyi]?|white)\b/, "white"], [/\b(cern[aeyi]?|black)\b/, "black"], [/\b(sed[aeyi]?|gr[ae]y)\b/, "grey"], [/\b(cerven[aeyi]?|red)\b/, "red"], [/\b(modr[aeyi]?|blue)\b/, "blue"], [/\b(zelen[aeyi]?|green)\b/, "green"], [/\b(zlut[aeyi]?|yellow)\b/, "yellow"], [/\b(hned[aeyi]?|brown)\b/, "brown"]];
const MATERIALS: [RegExp, string][] = [[/\bnerez\w*|\bstainless|\ba2\b|\ba4\b/, "stainless"], [/\bpozink\w*|\bzinc\w*|\bgalvan\w*/, "zinc"], [/\bmosaz\w*|\bbrass/, "brass"], [/\b(cu|med|copper)\b/, "cu"], [/\b(al|hlinik\w*|alumin\w*)\b/, "al"], [/\bpvc\b/, "pvc"], [/\b(plast\w*|nylon\w*|pa6)\b/, "plastic"], [/\bocel\w*|\bsteel\b/, "steel"]];
/** Differences in these do not prove different products: one product has several package sizes and package-level GTINs. */
const SOFT = new Set(["packaging", "ean"]);
const NUMERIC = new Set(["section", "current", "capacity", "conductors", "poles", "packaging", "voltage", "power"]);

/**
 * Category-specific identity rules as data. A category says how to recognise it,
 * which attributes it reads from the text and which of them must be present,
 * trusted and equal before two products can be verified as the same. Adding a
 * category means adding a policy here (and bumping POLICY); the classifier is generic.
 */
export interface CategoryPolicy {
  category: string;
  detect: (text: string) => boolean;
  required: string[];
  extract: (text: string, add: (key: string, value: string | undefined | null) => void) => void;
}
const CABLE = /\b(cyky|cysy|ayky|cykyle|cyh|h05vv|h07rn)[ -]?([jo])?\b/;
export const CATEGORY_POLICIES: CategoryPolicy[] = [
  {
    category: "cable",
    detect: (text) => CABLE.test(text),
    required: ["type", "conductors", "section"],
    extract(text, add) {
      const cable = text.match(CABLE)!;
      add("type", cable[2] ? `${cable[1]}-${cable[2]}` : cable[1]);
      const size = text.match(/\b(\d+)x(\d+(?:\.\d+)?)\b/);
      add("conductors", size?.[1]);
      add("section", size?.[2]);
    },
  },
  {
    category: "breaker",
    detect: (text) => /\bjistic\w*|\bcircuit breaker|\bmcb\b|\b[bcd]\d+\s*\/\s*[1-4]\b/.test(text),
    required: ["current", "poles", "curve", "capacity"],
    extract(text, add) {
      const short = text.match(/\b([bcd])\s*(\d+)\s*\/\s*([1-4])\b/);
      const compact = text.match(/\b([bcd])(\d+)\b/);
      add("current", short?.[2] ?? compact?.[2] ?? text.match(/\b(\d+(?:\.\d+)?)\s*a\b/)?.[1]);
      add("poles", short?.[3] ?? text.match(/\b([1-4])[\s-]*(?:p|pol\w*|poles?)\b/)?.[1]);
      add("curve", short?.[1] ?? compact?.[1] ?? text.match(/\b(?:char|charakteristika|curve)\.?\s*([bcd])\b/)?.[1]);
      add("capacity", text.match(/\b(\d+(?:\.\d+)?)\s*ka\b/)?.[1]);
    },
  },
];
/** Everything else: generic dimensions and diameter; nothing is required beyond the attributes either side states. */
const OTHER: CategoryPolicy = {
  category: "other",
  detect: () => true,
  required: [],
  extract(text, add) {
    const dims = text.match(/\b(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:x(\d+(?:\.\d+)?))?\b(\s*cm\b)?/);
    // Dimensions are compared in millimetres: "60x60 cm" is "600x600".
    if (dims) add("dimensions", dims.slice(1, 4).filter(Boolean).map((d) => String(Number(d) * (dims[4] ? 10 : 1))).join("x"));
    add("diameter", text.match(/\b(?:o|prumer|dn|d)\s*(\d+(?:\.\d+)?)\s*(?:mm)?\b/)?.[1]);
  },
};
const requiredFor = (category: string) => (CATEGORY_POLICIES.find((p) => p.category === category) ?? OTHER).required;

export function normalizeProduct(input: ProductInput): NormalizedProduct {
  const text = normalize(input.description);
  const attributes: Record<string, Attribute> = {};
  const descTrusted = !!input.trusted.description;
  const add = (key: string, value: string | undefined | null, trusted = descTrusted, source: Attribute["source"] = "description") => {
    if (!value || attributes[key]) return;
    attributes[key] = { value: NUMERIC.has(key) && /^\d+(\.\d+)?$/.test(value) ? String(Number(value)) : value, trusted, source };
  };
  if (input.manufacturer) add("manufacturer", manufacturerKey(input.manufacturer), !!input.trusted.manufacturer, "field");
  if (input.mpn) add("mpn", mpnKey(input.mpn), !!input.trusted.mpn, "field");
  const ean = input.ean?.replace(/\s/g, "");
  if (ean && validGtin(ean)) add("ean", gtinKey(ean), !!input.trusted.ean, "field");

  const policy = CATEGORY_POLICIES.find((p) => p.detect(text)) ?? OTHER;
  policy.extract(text, (key, value) => add(key, value));
  const category = policy.category;
  add("material", MATERIALS.find(([pattern]) => pattern.test(text))?.[1]);
  add("color", COLORS.find(([pattern]) => pattern.test(text))?.[1]);
  add("voltage", text.match(/\b(\d+(?:\/\d+)?)\s*v\b/)?.[1]);
  add("power", text.match(/\b(\d+(?:\.\d+)?)\s*w\b/)?.[1]);
  add("ip", text.match(/\bip\s*(\d{2})\b/)?.[1]);
  const pack = normalize(input.packaging ?? "") || text;
  const amount = pack.match(/\b(\d+(?:\.\d+)?)\s*(m|ks|pcs|kg)\b/);
  const count = pack.match(/\bbal\w*\.?\s*(\d+)/)?.[1];
  add("packaging", amount ? `${Number(amount[1])} ${amount[2] === "pcs" ? "ks" : amount[2]}` : count && `${count} ks`, !!input.packaging || descTrusted);

  // A specification stated twice with different values cannot establish identity.
  for (const [key, pattern] of Object.entries({ section: /\b\d+x(\d+(?:\.\d+)?)\b/g, capacity: /\b(\d+(?:\.\d+)?)\s*ka\b/g, current: /\b(\d+(?:\.\d+)?)\s*a\b/g }))
    if (attributes[key] && new Set([...text.matchAll(pattern)].map((m) => m[1])).size > 1) attributes[key].trusted = false;

  const keys: string[] = [];
  if (attributes.ean) keys.push(`gtin:${attributes.ean.value}`);
  if (attributes.manufacturer && attributes.mpn) keys.push(`mpn:${attributes.manufacturer.value}:${attributes.mpn.value}`);
  return { text, category, attributes, keys };
}

/** Stable identity of a supplier's product: same supplier + same identity fields. Prices and packaging are offer data and excluded. */
export function identityKey(input: ProductInput) {
  const parts = [input.supplierId, normalize(input.description), input.manufacturer ? manufacturerKey(input.manufacturer) : null, input.mpn ? mpnKey(input.mpn) : null, input.ean?.replace(/\s/g, "") || null, input.supplierCode?.trim().toUpperCase() || null];
  return createHash("sha256").update(JSON.stringify([REPRESENTATION_VERSION, ...parts])).digest("hex");
}

/** Text that represents product identity for lexical and semantic retrieval. Never prices. */
export function representation(input: ProductInput, normalized = normalizeProduct(input)) {
  const a = normalized.attributes;
  return [input.description, input.manufacturer && `výrobce ${input.manufacturer}`, input.mpn && `typ ${input.mpn}`, a.ean && `GTIN ${a.ean.value}`, normalized.category !== "other" && `kategorie ${normalized.category}`]
    .filter(Boolean).join(" | ");
}

export type Outcome = "equal" | "compatible" | "different" | "missing" | "uncertain";
export interface Comparison { attribute: string; left: string | null; right: string | null; outcome: Outcome; trusted: boolean }
export type Verdict = "verified" | "needs_review" | "incompatible";
export interface Classification { verdict: Verdict; method: "identifier+attributes" | "attributes"; comparisons: Comparison[]; explanation: string; policy: string }

/** Evidence-based comparison of two supplier products. Never uses a similarity score. */
export function classifyPair(a: NormalizedProduct, b: NormalizedProduct): Classification {
  const names = new Set([...requiredFor(a.category), ...requiredFor(b.category), ...Object.keys(a.attributes), ...Object.keys(b.attributes)]);
  const comparisons: Comparison[] = [...names].map((attribute) => {
    const x = a.attributes[attribute], y = b.attributes[attribute];
    let outcome: Outcome = !x && !y ? "missing" : !x || !y ? "uncertain" : x.value === y.value ? "equal" : SOFT.has(attribute) ? "compatible" : "different";
    // "069731" vs "69731": leading zeros may or may not be significant for a manufacturer, so this is
    // neither proof of identity (keys stay different, no auto-link) nor a conflict: a person decides.
    if (outcome === "different" && attribute === "mpn" && x!.value.replace(/^0+/, "") === y!.value.replace(/^0+/, "")) outcome = "uncertain";
    // "SCHNEIDER" vs "SCHNEIDER ELECTRIC": a shortened brand name is not evidence of a different manufacturer.
    if (outcome === "different" && attribute === "manufacturer" && (x!.value.startsWith(y!.value) || y!.value.startsWith(x!.value))) outcome = "uncertain";
    return { attribute, left: x?.value ?? null, right: y?.value ?? null, outcome, trusted: !!x?.trusted && !!y?.trusted };
  });
  const conflicts = comparisons.filter((c) => c.outcome === "different");
  const categoryConflict = a.category !== b.category && a.category !== "other" && b.category !== "other";
  const sharedKey = a.keys.find((k) => b.keys.includes(k));
  const strong = !!sharedKey && (sharedKey.startsWith("gtin:") ? a.attributes.ean.trusted && b.attributes.ean.trusted : a.attributes.manufacturer.trusted && b.attributes.manufacturer.trusted && a.attributes.mpn.trusted && b.attributes.mpn.trusted);
  const identity = [...requiredFor(a.category), ...["material", "color", "voltage", "dimensions", "diameter", "power", "ip"].filter((n) => a.attributes[n] || b.attributes[n])];
  const complete = a.category === b.category && identity.every((n) => comparisons.some((c) => c.attribute === n && c.outcome === "equal" && c.trusted));
  const packaging = comparisons.find((c) => c.attribute === "packaging" && c.outcome === "compatible");
  const missing = comparisons.filter((c) => identity.includes(c.attribute) && (c.outcome !== "equal" || !c.trusted)).map((c) => c.attribute);
  const method = sharedKey ? "identifier+attributes" : "attributes";

  if (categoryConflict || conflicts.some((c) => c.trusted))
    return { verdict: "incompatible", method, comparisons, policy: POLICY, explanation: `Technický rozpor: ${categoryConflict ? "kategorie" : conflicts.filter((c) => c.trusted).map((c) => c.attribute).join(", ")}.` };
  if (strong && complete && !conflicts.length && !packaging)
    return { verdict: "verified", method, comparisons, policy: POLICY, explanation: "Shodný ověřený identifikátor a všechny určující parametry souhlasí." };
  const zeros = comparisons.find((c) => c.attribute === "mpn" && c.outcome === "uncertain" && c.left && c.right);
  const reasons = [
    !strong && "chybí shodný ověřený identifikátor (GTIN nebo výrobce + typové číslo)",
    zeros && `typová čísla se liší jen úvodními nulami (${zeros.left} / ${zeros.right}), jejich význam nelze ověřit`,
    comparisons.some((c) => c.attribute === "manufacturer" && c.outcome === "uncertain" && c.left && c.right) && "výrobce je uveden v různé délce názvu",
    missing.length && `neověřené nebo chybějící parametry: ${missing.join(", ")}`,
    conflicts.length && `nepotvrzený rozpor: ${conflicts.map((c) => c.attribute).join(", ")}`,
    packaging && `jiné balení (${packaging.left} / ${packaging.right}) – nabídky nejsou automaticky zaměnitelné`,
  ].filter(Boolean);
  return { verdict: "needs_review", method, comparisons, policy: POLICY, explanation: `Vyžaduje kontrolu: ${reasons.join("; ")}.` };
}

/** Complete linkage: a product matches a canonical product only if it is compatible with every member. */
export function classifyAgainstMembers(query: NormalizedProduct, members: NormalizedProduct[]): Classification {
  if (!members.length) throw new Error("A canonical product without members cannot be matched");
  const results = members.map((m) => classifyPair(query, m));
  const worst = results.find((r) => r.verdict === "incompatible") ?? results.find((r) => r.verdict === "needs_review");
  return worst ?? results[0];
}
