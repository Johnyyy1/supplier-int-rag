/**
 * Locale-aware number parsing and exact decimal arithmetic. Money never goes
 * through binary floating point, and never through an LLM.
 */

export type ParsedNumber = { ok: true; value: string } | { ok: false; reason: "unparseable" | "ambiguous" };

const SEP = "[ \\u00a0\\u202f.,']";
// Grouped thousands ("1 234 567,50", "1.234,50", "1,234.50") first, then plain ("1234,5").
const NUMBER = new RegExp(`[-\\u2212]?\\d{1,3}(?:${SEP}\\d{3})+(?:[.,]\\d+)?(?!\\d)|[-\\u2212]?\\d+(?:[.,]\\d+)?`);

/**
 * Parses the first number in `text`. Czech conventions win: a lone comma is a
 * decimal separator. A lone separator followed by exactly three digits
 * ("1.234", "12,500") could mean either, so it is reported as ambiguous.
 */
export function parseNumber(text: string | null | undefined): ParsedNumber {
  const match = text?.match(NUMBER);
  if (!match) return { ok: false, reason: "unparseable" };
  const raw = match[0].replace(/−/, "-");
  const negative = raw.startsWith("-");
  const body = raw.replace(/^-/, "").replace(/[   ']/g, "");
  const separators = body.replace(/\d/g, "");
  let integer: string;
  let fraction = "";

  if (!separators) integer = body;
  else {
    const last = Math.max(body.lastIndexOf("."), body.lastIndexOf(","));
    const lastSep = body[last];
    const unique = new Set(separators);
    if (unique.size === 2) {
      // Mixed: the last separator is the decimal one, the other groups thousands.
      if (separators.indexOf(lastSep) !== separators.length - 1) return { ok: false, reason: "unparseable" };
      integer = body.slice(0, last).replace(/[.,]/g, "");
      fraction = body.slice(last + 1);
    } else if (separators.length > 1) {
      integer = body.replace(/[.,]/g, ""); // "1.234.567"
    } else {
      const before = body.slice(0, last);
      const after = body.slice(last + 1);
      if (after.length === 3 && before !== "0" && before.length <= 3) return { ok: false, reason: "ambiguous" };
      integer = before;
      fraction = after;
    }
  }
  integer = integer.replace(/^0+(?=\d)/, "");
  const value = `${negative ? "-" : ""}${integer}${fraction ? `.${fraction}` : ""}`;
  return { ok: true, value };
}

/** Converts a typed spreadsheet number to its shortest exact decimal string. */
export function numberToDecimal(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Non-finite number");
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value.toFixed(20).replace(/\.?0+$/, "");
}

// --- exact decimals as (bigint, scale) ---

interface Dec {
  n: bigint;
  scale: number;
}

function dec(value: string): Dec {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new Error(`Not a decimal: ${value}`);
  const [i, f = ""] = value.split(".");
  return { n: BigInt(i + f), scale: f.length };
}

function str({ n, scale }: Dec): string {
  const negative = n < 0n;
  const digits = (negative ? -n : n).toString().padStart(scale + 1, "0");
  const i = digits.slice(0, digits.length - scale);
  const f = scale ? `.${digits.slice(-scale)}` : "";
  return `${negative ? "-" : ""}${i}${f}`;
}

const align = (a: Dec, b: Dec): [bigint, bigint, number] => {
  const scale = Math.max(a.scale, b.scale);
  return [a.n * 10n ** BigInt(scale - a.scale), b.n * 10n ** BigInt(scale - b.scale), scale];
};

export function mul(a: string, b: string): string {
  const x = dec(a);
  const y = dec(b);
  return str({ n: x.n * y.n, scale: x.scale + y.scale });
}

/** a / b rounded half away from zero to `scale` places. */
export function div(a: string, b: string, scale = 6): string {
  const [x, y] = align(dec(a), dec(b));
  if (y === 0n) throw new Error("Division by zero");
  const numerator = x * 10n ** BigInt(scale) * 2n;
  let q = numerator / y;
  q = q >= 0n ? (q + 1n) / 2n : (q - 1n) / 2n;
  return trim(str({ n: q, scale }));
}

export function sub(a: string, b: string): string {
  const [x, y, scale] = align(dec(a), dec(b));
  return str({ n: x - y, scale });
}

export function add(a: string, b: string): string {
  const [x, y, scale] = align(dec(a), dec(b));
  return str({ n: x + y, scale });
}

export function compare(a: string, b: string): -1 | 0 | 1 {
  const [x, y] = align(dec(a), dec(b));
  return x < y ? -1 : x > y ? 1 : 0;
}

export const isNegative = (a: string) => a.startsWith("-") && compare(a, "0") < 0;
export const abs = (a: string) => a.replace(/^-/, "");

/** Drops trailing fractional zeros: "18.500000" → "18.5". */
export function trim(a: string): string {
  return a.includes(".") ? a.replace(/0+$/, "").replace(/\.$/, "") : a;
}

/** Equal within an absolute tolerance, e.g. rounding to cents. */
export function within(a: string, b: string, tolerance: string): boolean {
  return compare(abs(sub(a, b)), tolerance) <= 0;
}

/** Smallest integer n ≥ a / b, for positive a and b ("how many packages"). */
export function ceilDiv(a: string, b: string): string {
  const [x, y] = align(dec(a), dec(b));
  if (y <= 0n || x < 0n) throw new Error("ceilDiv needs a ≥ 0 and b > 0");
  const q = x / y;
  return String(q * y < x ? q + 1n : q);
}

/** Exactly `places` fractional digits, rounding half away from zero: fixed("18.5", 2) → "18.50". */
export function fixed(a: string, places = 2): string {
  const r = div(a, "1", places);
  if (!places) return r;
  const [i, f = ""] = r.split(".");
  return `${i}.${f.padEnd(places, "0")}`;
}

/** Decimal with at most 2 places → integer minor units, exact. */
export function toMinor(a: string): bigint {
  const { n, scale } = dec(a);
  if (scale > 2) throw new Error(`More than 2 decimal places: ${a}`);
  return n * 10n ** BigInt(2 - scale);
}

export function fromMinor(n: bigint): string {
  return str({ n, scale: 2 });
}
