import { mul, parseNumber } from "./numbers.ts";

export const BASE_UNITS = ["ks", "m", "kg", "bal"] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];
/** ISO codes parseCurrency can return; the only currencies a reviewer may enter. */
export const CURRENCIES = ["CZK", "EUR", "USD", "PLN", "GBP"] as const;

/** Recognized unit spellings → base unit and multiplier. Unknown units stay unknown, never guessed. */
const UNITS: Record<string, { unit: BaseUnit; factor: string }> = {};
const add = (unit: BaseUnit, factor: string, ...names: string[]) => names.forEach((n) => (UNITS[n] = { unit, factor }));
add("ks", "1", "ks", "kus", "kusy", "kusu", "pc", "pcs", "piece", "pieces", "ea", "stk", "st");
add("m", "1", "m", "bm", "mb", "metr", "metry", "metru", "meter", "meters", "lfm");
add("m", "1000", "km");
add("kg", "1", "kg");
add("kg", "0.001", "g");
add("bal", "1", "bal", "baleni", "balik", "pack", "pkg");

// Words that appear in price-unit text but are not units.
const IGNORE = new Set([
  ...["kc", "czk", "eur", "usd", "za", "per", "cena", "ceny", "bez", "s", "vc", "dph", "vat", "x"],
  ...["mj", "jednotka", "jednotku", "jednotky", "mnozstvi", "price", "unit"],
]);

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export interface UnitAmount {
  /** Count of `unit` the text refers to, e.g. "100" for "za 100 m"; null when no number is given. */
  quantity: string | null;
  unit: BaseUnit | null;
  /** The unit text as written, e.g. "bm", "role", "Kč/100 m". */
  raw: string | null;
}

/**
 * Finds the first unit word (skipping currency/VAT words) and the number
 * directly before it. "Kč/100 m" → 100 m, "ks" → 1 ks, "role" → unknown unit.
 */
export function parseUnitAmount(text: string | null | undefined): UnitAmount {
  if (!text) return { quantity: null, unit: null, raw: null };
  const tokens = [...fold(text).matchAll(/(\d[\d\s .,]*)?\s*([a-z]+)\.?/g)];
  for (const [, number, word] of tokens) {
    if (IGNORE.has(word)) continue;
    const known = UNITS[word];
    const parsed = number ? parseNumber(number) : null;
    let quantity = parsed?.ok ? parsed.value : null;
    if (known && quantity && known.factor !== "1") quantity = mul(quantity, known.factor);
    else if (known && !quantity && known.factor !== "1") quantity = known.factor;
    return { quantity, unit: known?.unit ?? null, raw: text.trim() };
  }
  const parsed = parseNumber(text);
  return { quantity: parsed.ok ? parsed.value : null, unit: null, raw: null };
}

/** Package content: the first number with a known unit. "bal (50 ks)" → 50 ks, "buben 500 m" → 500 m. */
export function parsePackage(text: string | null | undefined): UnitAmount {
  if (!text) return { quantity: null, unit: null, raw: null };
  for (const [, number, word] of fold(text).matchAll(/(\d[\d\s\u00a0.,]*)\s*([a-z]+)/g)) {
    const known = UNITS[word];
    const parsed = parseNumber(number);
    if (known && parsed.ok) return { quantity: mul(parsed.value, known.factor), unit: known.unit, raw: text.trim() };
  }
  return { quantity: null, unit: null, raw: null };
}

/** Maps a currency mention to ISO 4217. Returns null when unrecognized. */
export function parseCurrency(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = fold(text);
  if (/\bczk\b|\bkc\b|korun/.test(t)) return "CZK";
  if (/\beur\b|€|euro/.test(t)) return "EUR";
  if (/\busd\b|\$|dolar/.test(t)) return "USD";
  if (/\bpln\b|\bzl\b|zlot/.test(t)) return "PLN";
  if (/\bgbp\b|£/.test(t)) return "GBP";
  return null;
}

/** "bez DPH" → excl, "s DPH" / "vč. DPH" → incl, otherwise null. */
export function parseVatBasis(text: string | null | undefined): "excl" | "incl" | null {
  if (!text) return null;
  const t = fold(text);
  if (/\bbez\b.*\b(dph|vat)\b|excl|\bnetto\b|without vat/.test(t)) return "excl";
  if (/\b(s|vc|vcetne|vcet|incl|including)\b.*\b(dph|vat)\b|\bbrutto\b/.test(t)) return "incl";
  return null;
}

/** "21 %" → "21". Only plausible rates are accepted. */
export function parseVatRate(text: string | null | undefined): string | null {
  const match = text?.match(/(\d{1,2}(?:[.,]\d+)?)\s*%/);
  return match ? match[1].replace(",", ".") : null;
}

/** "3 pracovní dny" → 3, "2 týdny" → 14. "skladem" or "na dotaz" stay null. */
export function parseDeliveryDays(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = fold(text);
  const days = t.match(/(\d+)\s*(?:-\s*\d+\s*)?(?:prac\w*\.?\s*)?(?:dn|den|dni|day)/);
  if (days) return Number(days[1]);
  const weeks = t.match(/(\d+)\s*(?:-\s*\d+\s*)?(?:tyd|week)/);
  return weeks ? Number(weeks[1]) * 7 : null;
}

/** Day-first Czech dates, ISO dates. Returns ISO yyyy-mm-dd or null. */
export function parseDate(text: string | null | undefined): string | null {
  if (!text) return null;
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  const cz = text.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  const parts = iso ? [iso[1], iso[2], iso[3]] : cz ? [cz[3], cz[2], cz[1]] : null;
  if (!parts) return null;
  const [y, m, d] = parts;
  const value = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const check = new Date(`${value}T00:00:00Z`);
  return check.toISOString().slice(0, 10) === value ? value : null;
}
