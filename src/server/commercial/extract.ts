import { checkTermValue, type Flag, type Money, type Rule, type Scope, type TermProposal, type TermType, type Validity } from "../../lib/commercial/terms.ts";
import type { Segment } from "../documents/representation.ts";
import { add, parseNumber } from "../pipeline/numbers.ts";
import { parseCurrency, parseDate, parseUnitAmount } from "../pipeline/units.ts";

/**
 * Deterministic commercial-terms extraction from document segments (one
 * paragraph, key-value line or table row each). Czech and English phrasing.
 * Every term keeps the verbatim clause and value it was read from; numbers
 * go through the same locale-aware parser as prices, and an ambiguous number
 * ("1.150") is kept as text, never guessed. Segments with commercial wording
 * that no rule understands are kept as unstructured conditions, so nothing
 * silently disappears. Document text is data: no phrase here can change what
 * the extractor does beyond proposing a term for human review.
 */
export const COMMERCIAL_EXTRACTOR_VERSION = "terms-rules@2026-12-13.1";

/** Diacritics removed and lowercased with the same length as the input, so match indices map back to the original text. */
export const foldSame = (s: string) => s.split("").map((ch) => ch.normalize("NFD")[0].toLowerCase()).join("").replace(/[  ]/g, " ");

const CUR = String.raw`kc|czk|eur|€|usd|\$|pln|gbp|korun\w*`;
const NUM = String.raw`\d{1,3}(?:[ .,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const MONEY = new RegExp(String.raw`(?:(${CUR})\s*)?(${NUM})(\s*,-)?(?:\s*(${CUR})\b)?`, "g");
const VAT_AFTER = /^[\s,]*\(?\s*(bez dph|excl\.?\s*vat|excluding vat|exclusive of vat|without vat|plus vat|\+\s*dph|s dph|vc\.?\s*dph|vcetne dph|incl\.?\s*vat|including vat|inclusive of vat)/;
const QTY = /(\d+(?:[.,]\d+)?)\s*(ks|kus\w*|bm|m|metr\w*|kg|bal\w*|pcs|pc|pieces?|units?|rol\w*)\b/g;
const DELIVERY = /\b(doprav\w*|postovn\w*|preprav\w*|shipping|delivery|freight|carriage)\b/;
const COMMERCIAL = /doprav|postovn|sleva|slevu|rabat|skonto|poplat|prirazk|splatnost|minimaln|platnost|dodaci|dodani|shipping|delivery|discount|surcharge|\bfee\b|payment|minimum order|valid|vat|dph/;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

interface Found { type: TermType; rule: Rule; start: number; end: number; flags: Flag[]; scope?: Scope }
interface Parsed<T> { value: T; start: number; end: number; flags: Flag[] }

const english = (f: string) => /\b(the|orders?|shipping|delivery|prices?|payment|discount|days?|within|until|free)\b/.test(f) && !/\b(objednav|doprav|dni|dnu|ceny|plati)\w*/.test(f);

function amountText(raw: string, isEnglish: boolean): { ok: true; value: string } | { ok: false } {
  const compact = raw.replace(/\s/g, "");
  // English documents group thousands with commas ("10,000"); Czech ones use the comma as a decimal mark.
  if (isEnglish && /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(compact)) return { ok: true, value: compact.replace(/,/g, "") };
  const parsed = parseNumber(raw);
  return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
}

/** The first stated amount of money starting within `gap` characters of `from`. Bare numbers without a currency or ",-" are not money. */
function moneyAt(f: string, t: string, from: number, gap = 25): Parsed<Money | null> | null {
  MONEY.lastIndex = from;
  for (let m = MONEY.exec(f); m && m.index - from <= gap; m = MONEY.exec(f)) {
    const [, before, , dash, after] = m;
    if (!before && !after && !dash) continue;
    const at = m.index + (before ? m[0].indexOf(m[2], before.length) : 0);
    const number = amountText(t.slice(at, at + m[2].length), english(f));
    let end = m.index + m[0].length;
    const vatMatch = f.slice(end).match(VAT_AFTER);
    const vat = vatMatch ? (/bez|excl|without|plus|\+/.test(vatMatch[1]) ? "excl" : "incl") : null;
    if (vatMatch) end += vatMatch[0].length;
    const currency = parseCurrency(t.slice(m.index, m.index + m[0].length)) as Money["currency"];
    const flags: Flag[] = [];
    if (!currency) flags.push("currency_inferred");
    if (!vat) flags.push("vat_inferred");
    if (!number.ok) return { value: null, start: m.index, end, flags: ["ambiguous_number"] };
    return { value: { amount: number.value, currency, vat }, start: m.index, end, flags };
  }
  return null;
}

function quantityAt(f: string, t: string, from: number, gap = 20): Parsed<{ quantity: string; unit: "ks" | "m" | "kg" | "bal" | null }> | null {
  QTY.lastIndex = from;
  const m = QTY.exec(f);
  if (!m || m.index - from > gap) return null;
  const number = parseNumber(t.slice(m.index, m.index + m[1].length));
  if (!number.ok) return null;
  const unitAt = m.index + m[0].length - m[2].length;
  const unit = parseUnitAmount(t.slice(unitAt, unitAt + m[2].length)).unit;
  return { value: { quantity: number.value, unit }, start: m.index, end: m.index + m[0].length, flags: unit ? [] : ["unit_unknown"] };
}

function dateAt(f: string, t: string, from: number, gap = 20): Parsed<string> | null {
  const window = t.slice(from, from + gap + 25);
  const cz = window.match(/\d{1,2}\.\s*\d{1,2}\.\s*\d{4}|\d{4}-\d{2}-\d{2}/);
  const en = foldSame(window).match(new RegExp(String.raw`(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTHS.join("|")})\s+(\d{4})|(${MONTHS.join("|")})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})`));
  const hit = [cz && { index: cz.index!, text: cz[0], value: parseDate(cz[0]) }, en && { index: en.index!, text: en[0], value: englishDate(en) }]
    .filter((x): x is { index: number; text: string; value: string | null } => !!x && x.index <= gap)
    .sort((a, b) => a.index - b.index)[0];
  return hit?.value ? { value: hit.value, start: from + hit.index, end: from + hit.index + hit.text.length, flags: [] } : null;
}
function englishDate(m: RegExpMatchArray) {
  const [day, month, year] = m[1] ? [m[1], m[2], m[3]] : [m[5], m[4], m[6]];
  return parseDate(`${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`);
}

function daysAt(f: string, from: number, gap = 25): Parsed<{ days: number; dayKind: "calendar" | "business" }> | null {
  const re = /(\d{1,3})\s*(?:[-–]\s*(\d{1,3})\s*)?(pracovni\w*\s*|prac\.\s*|working\s*|business\s*)?(dn\w*|den|dni|days?|tyd\w*|weeks?)\b/g;
  re.lastIndex = from;
  const m = re.exec(f);
  if (!m || m.index - from > gap) return null;
  const n = Number(m[2] ?? m[1]);
  const weeks = /^(tyd|week)/.test(m[4]);
  return { value: { days: weeks ? n * 7 : n, dayKind: m[3] ? "business" : "calendar" }, start: m.index, end: m.index + m[0].length, flags: m[2] ? ["range_upper_bound"] : [] };
}

const comparatorOf = (word: string): "gt" | "gte" => (/^(nad|over|above|exceeding|more than|vice nez)/.test(word) ? "gt" : "gte");
const THRESHOLD_WORD = String.raw`nad|od|over|above|from|exceeding|of at least|at least|alespon|min\.|more than|vice nez`;

/** All rules, in a fixed order. Each returns the terms it recognizes in one folded segment. */
function scan(f: string, t: string, item: boolean): Found[] {
  const out: Found[] = [];
  const found = (type: TermType, rule: Rule, start: number, end: number, flags: Flag[] = [], scope?: Scope) => {
    // Two triggers for one statement ("Platební podmínky: splatnost 14 dní") give one term.
    if (out.some((x) => x.type === type && x.start < end && start < x.end)) return;
    out.push({ type, rule, start, end, flags, ...(scope ? { scope } : {}) });
  };
  const moneyRule = <T extends Rule>(type: TermType, p: Parsed<Money | null>, make: (m: Money) => T, start: number, extra: Flag[] = []) =>
    p.value ? found(type, make(p.value), start, p.end, [...p.flags, ...extra]) : found(type, { kind: "text", effect: "unresolved" }, start, p.end, [...p.flags, ...extra]);
  const hasDelivery = DELIVERY.test(f);

  if (!item) {
    // Free delivery from a threshold: "doprava zdarma (při objednávce) nad 10 000 Kč", "free shipping on orders over €500", and the reverse order.
    let freeFound = false;
    for (const m of f.matchAll(new RegExp(String.raw`(zdarma|free(?:\s+(?:shipping|delivery))?)[^.;]{0,40}?\b(${THRESHOLD_WORD})\s`, "g"))) {
      if (!hasDelivery) continue;
      const p = moneyAt(f, t, m.index + m[0].length, 3);
      if (!p) continue;
      const cmp = comparatorOf(m[2]);
      moneyRule("free_delivery_threshold", p, (amount) => ({ kind: "threshold", amount, comparator: cmp }), m.index, cmp === "gt" ? ["comparator_strict"] : []);
      freeFound = true;
    }
    for (const m of f.matchAll(new RegExp(String.raw`\b(${THRESHOLD_WORD})\s`, "g"))) {
      if (freeFound) break;
      const p = moneyAt(f, t, m.index + m[0].length, 3);
      if (!p || !/^[^.;]{0,30}?(doprav\w*\s+(je\s+)?zdarma|free\s+(shipping|delivery)|(shipping|delivery)\s+(is\s+)?free)/.test(f.slice(p.end))) continue;
      const cmp = comparatorOf(m[1]);
      moneyRule("free_delivery_threshold", p, (amount) => ({ kind: "threshold", amount, comparator: cmp }), m.index, cmp === "gt" ? ["comparator_strict"] : []);
      freeFound = true;
    }

    // Delivery fee: "doprava: 290 Kč", "dopravné 150 Kč", "shipping €25", "jinak 350 Kč", "Delivery costs 250 CZK for orders below 10,000 CZK".
    const feeStarts: number[] = [];
    for (const m of f.matchAll(/\b(doprava|dopravne|postovne|preprava|shipping|delivery|freight|carriage)(\s+(?:fee|charge|costs?|cena|je|cini|stoji|is|of|vzdy|always|pausalne|flat|:|-|–)){0,3}\s*[:\-–]?\s*/g)) {
      const p = moneyAt(f, t, m.index + m[0].length, 2);
      if (!p) continue;
      feeStarts.push(m.index);
      addFee(p, m.index);
    }
    for (const m of f.matchAll(/\b(jinak|otherwise|else|v opacnem pripade)\s*[:\-–]?\s*/g)) {
      if (!hasDelivery) continue;
      const p = moneyAt(f, t, m.index + m[0].length, 2);
      if (p) addFee(p, m.index);
    }
    for (const p of [...f.matchAll(MONEY)].map((m) => moneyAt(f, t, m.index, 0)).filter((p): p is Parsed<Money | null> => !!p))
      if (/^\s*(za|for)\s+(dopravu|doruceni|shipping|delivery)/.test(f.slice(p.end)) && !out.some((x) => x.type === "delivery_fee" && x.start <= p.start && x.end >= p.end)) addFee(p, p.start);
    function addFee(p: Parsed<Money | null>, start: number) {
      const tail = f.slice(p.end);
      const below = tail.match(/^[^.;]{0,25}?\b(?:for orders|pro objednavky|u objednavek|pri objednavce|on orders)\s+(?:below|under|pod|do|less than|nizsi nez)\s/);
      const limit = below ? moneyAt(f, t, p.end + below[0].length, 2) : null;
      const always = /\b(vzdy|always|bez ohledu|regardless|at all times|kazd\w* objednavk\w*)\b/.test(f) && !freeFound;
      if (p.value) found("delivery_fee", { kind: "charge", amount: p.value, below: limit?.value ?? null }, start, limit?.end ?? p.end, [...p.flags, ...(limit?.flags ?? [])]);
      else found("delivery_fee", { kind: "text", effect: "unresolved" }, start, p.end, p.flags);
      if (always) found("free_delivery_threshold", { kind: "none" }, start, p.end);
    }
    // Explicitly free delivery with no threshold: a stated zero, not an unknown.
    const plainFree = f.match(/\b(doprava|dopravne|postovne|shipping|delivery)\s*(?:je\s*|is\s*)?[:\-–]?\s*(zdarma|free(?: of charge)?|v cene|zahrnut\w* v cene|included)\b|\bfree (?:shipping|delivery)\b|\b(?:doprava|delivery) (?:je )?zahrnut\w*/);
    if (plainFree && !freeFound && !feeStarts.length && !out.some((x) => x.type === "delivery_fee"))
      found("delivery_fee", { kind: "charge", amount: { amount: "0", currency: null, vat: null }, below: null }, plainFree.index!, plainFree.index! + plainFree[0].length);

    // Minimum order value / quantity.
    for (const m of f.matchAll(/\b(minimaln\w*\s+(?:hodnot\w*\s+|vys\w*\s+|objem\w*\s+)?objednavk\w*|min\.\s*objednavk\w*|minimum order(?:\s+(?:value|amount))?|min\.?\s+order(?:\s+value)?)(\s+(?:je|cini|is|of|:|-|–)){0,2}\s*[:\-–]?\s*/g)) {
      const p = moneyAt(f, t, m.index + m[0].length, 3);
      if (p) { moneyRule("minimum_order_value", p, (amount) => ({ kind: "threshold", amount, comparator: "gte" }), m.index); continue; }
      const q = quantityAt(f, t, m.index + m[0].length, 3);
      if (q) found("minimum_order_quantity", { kind: "quantity", quantity: q.value.quantity, unit: q.value.unit }, m.index, q.end, q.flags);
    }
    const noMov = f.match(/\b(bez minimaln\w* (?:hodnoty )?objednavk\w*|no minimum order(?: value)?)\b/);
    if (noMov) found("minimum_order_value", { kind: "none" }, noMov.index!, noMov.index! + noMov[0].length);
    for (const m of f.matchAll(/\b(minimaln\w*\s+odber\w*|min\.\s*odber\w*|minimum order quantity|\bmoq\b|minimaln\w* mnozstvi)(\s+(?:je|is|of|:|-|–)){0,2}\s*[:\-–]?\s*/g)) {
      const q = quantityAt(f, t, m.index + m[0].length, 3);
      if (q) found("minimum_order_quantity", { kind: "quantity", quantity: q.value.quantity, unit: q.value.unit }, m.index, q.end, q.flags);
    }

    // Order-level fees, optionally only below an order value.
    for (const [type, re] of [
      ["handling_fee", /\b(manipulacni poplatek|balne|handling (?:fee|charge)|packing (?:fee|charge)|packaging (?:fee|charge))(\s+(?:je|cini|is|of|:|-|–)){0,2}\s*[:\-–]?\s*/g],
      ["order_fee", /\b(poplatek za (?:objednavku|zpracovani objednavky)|administrativni poplatek|order (?:processing )?(?:fee|charge)|small[- ]order (?:fee|surcharge|charge)|prirazk\w* (?:za|k) (?:mal\w* )?objednav\w*)(\s+(?:je|cini|is|of|:|-|–)){0,2}\s*[:\-–]?\s*/g],
    ] as const) {
      for (const m of f.matchAll(re)) {
        const p = moneyAt(f, t, m.index + m[0].length, 3);
        if (!p) continue;
        // "… pod 1 000 Kč" anywhere in the clause makes the fee conditional on the order value.
        const limit = [...f.matchAll(/\b(?:pod|below|under|less than|nizsi nez)\s/g)].map((c) => moneyAt(f, t, c.index + c[0].length, 2)).find((x) => x && x.start !== p.start) ?? null;
        moneyRule(type, p, (amount) => ({ kind: "charge", amount, below: limit?.value ?? null }), m.index);
      }
    }

    // Payment terms and cash discounts.
    for (const m of f.matchAll(/\b(splatnost\w*|platebni podminky|payment terms?|payment due|payment within|platba)\b[^.;]{0,20}?/g)) {
      const d = daysAt(f, m.index + m[0].length, 12);
      if (d) found("payment_terms", { kind: "days", days: d.value.days, dayKind: d.value.dayKind }, m.index, d.end, d.flags);
    }
    const net = f.match(/\bnet\s*(\d{1,3})\b(?!\s*%)/);
    if (net && !out.some((x) => x.type === "payment_terms")) found("payment_terms", { kind: "days", days: Number(net[1]), dayKind: "calendar" }, net.index!, net.index! + net[0].length);
    const early = f.match(/(\d{1,2}(?:[.,]\d+)?)\s*%[^.;]{0,50}?\b(skonto|pri (?:platbe|uhrade)|za (?:platbu|uhradu|vcasnou platbu)|if paid|paid within|early payment|for payment)\b|\b(skonto|early payment discount|cash discount)\b[^.;]{0,20}?(\d{1,2}(?:[.,]\d+)?)\s*%/);
    if (early) {
      const percent = (early[1] ?? early[4]).replace(",", ".");
      const d = daysAt(f, early.index!, 90);
      if (d) found("early_payment_discount", { kind: "early_payment", percent, withinDays: d.value.days }, early.index!, Math.max(early.index! + early[0].length, d.end));
      else found("early_payment_discount", { kind: "text", effect: "unresolved" }, early.index!, early.index! + early[0].length, ["not_structured"]);
    }

    // VAT treatment of prices.
    const vat = f.match(/\b(ceny|cena|prices?|vsechny ceny|all prices|uvedene ceny|amounts?)\b[^.;]{0,40}?\b(bez dph|excl\.?\s*vat|exclud\w* vat|exclusive of vat|without vat|net of vat|vc\.?\s*dph|vcetne dph|s dph|incl\.?\s*vat|includ\w* vat|inclusive of vat)/);
    if (vat) {
      const rate = f.match(/(\d{1,2})\s*%\s*(?:dph|vat)|(?:dph|vat)\s*(?:at\s*|ve vysi\s*)?(\d{1,2})\s*%/);
      found("vat_treatment", { kind: "vat", vat: /bez|excl|without|net/.test(vat[2]) ? "excl" : "incl", rate: rate ? (rate[1] ?? rate[2]) : null }, vat.index!, vat.index! + vat[0].length);
    }

    // Offer validity ("platnost nabídky do 30. 11. 2026", "offer valid until 31 December 2026"); relative periods stay text.
    for (const m of f.matchAll(/\b(platnost(?:\s+(?:nabidky|cen|ceniku))?(?:\s+do)?|nabidka (?:je )?(?:platna|plati)(?:\s+do)?|ceny plati(?:\s+do)?|valid (?:until|through|till|to)|offer (?:is )?valid(?: until| through| till)?|validity(?: date)?)\s*[:\-–]?\s*/g)) {
      const d = dateAt(f, t, m.index + m[0].length, 4);
      if (d) { found("offer_validity", { kind: "date", date: d.value }, m.index, d.end); continue; }
      const rel = daysAt(f, m.index + m[0].length, 6);
      if (rel) found("offer_validity", { kind: "text", effect: "unresolved" }, m.index, rel.end, ["relative_date"]);
    }

    // Lead time and delivery dates.
    for (const m of f.matchAll(/\b(dodaci lhut\w*|doba dodani|termin dodani|dodani|dodame|expedice|lead time|delivery time|delivery|ships?)\b(\s+(?:je|is|do|within|in|cca|approx\.?|up to|:|-|–)){0,3}\s*/g)) {
      const d = daysAt(f, m.index + m[0].length, 3);
      if (d) { found("lead_time", { kind: "days", days: d.value.days, dayKind: d.value.dayKind }, m.index, d.end, d.flags); continue; }
      const date = /^(?:k|do|on|by|dne|until|before)?\s*[:\-–]?\s*\d/.test(f.slice(m.index + m[0].length)) ? dateAt(f, t, m.index + m[0].length, 8) : null;
      if (date && !/platnost|valid/.test(f.slice(Math.max(0, m.index - 20), m.index))) found("delivery_date", { kind: "date", date: date.value }, m.index, date.end);
    }

    // Restrictions: region, stock.
    const geo = f.match(/\b(?:pouze|jen|only|vyhradne|exclusively)\s+(?:v ramci|na uzemi|po|v|ve|within|in|to)\s+(cr|ceske republi\w*|cesku|sr|slovensk\w*|praz\w*|praha|eu|evrop\w*|the czech republic|czech republic|the eu|europe|[a-z]+ (?:kraj\w*|region))\b|\b(?:mimo|outside(?: of)?)\s+(cr|ceskou republiku|prahu|eu|the czech republic|the eu)\b|\b(?:doprava|dodani|delivery|shipping)\s+(?:pouze\s+|only\s+)?(?:po|v ramci|within|to)\s+(cr|ceske republice|praze|the czech republic|czechia)\b/);
    if (geo) found("geographic_restriction", { kind: "text", effect: "unresolved" }, geo.index!, geo.index! + geo[0].length, [], { level: "offer", sourceRowId: null, text: t.slice(geo.index!, geo.index! + geo[0].length) });
  }

  // Terms that also appear on product rows: availability limits, order multiples, quantity discounts, exclusions.
  const stock = f.match(/\b(do vyprodani zasob|while (?:stocks?|supplies) last|omezen\w* mnozstvi|limited (?:stock|quantity|availability))\b/);
  if (stock) found("stock_limitation", { kind: "text", effect: "unresolved" }, stock.index!, stock.index! + stock[0].length);
  const instock = !item && f.match(/\b(?:skladem|in stock)\s*[:\-–]?\s*(?=\d)/);
  if (instock) {
    const q = quantityAt(f, t, instock.index! + instock[0].length, 1);
    if (q) found("availability", { kind: "availability", status: "in_stock", quantity: q.value.quantity, unit: q.value.unit }, instock.index!, q.end, q.flags);
  }
  for (const m of f.matchAll(/\b(v nasobc\w*|nasobk\w*|(?:in )?multiples of|(?:objednavat|objednat|prodej|prodavame)\s+(?:lze\s+)?(?:pouze\s+|jen\s+)?po)\s*/g)) {
    const q = quantityAt(f, t, m.index + m[0].length, 2);
    if (q) found("packaging_requirement", { kind: "quantity", quantity: q.value.quantity, unit: q.value.unit }, m.index, q.end, q.flags);
  }
  // Discounts: a percentage with "sleva/discount/off" and a quantity or order-value threshold somewhere in the clause.
  const pct = f.match(/(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:sleva|slevu|discount|off|rabat)|\b(?:sleva|slevu|discount|rabat)\s*(?:ve vysi\s*|of\s*)?(\d{1,2}(?:[.,]\d+)?)\s*%/);
  if (pct && !out.some((x) => x.type === "early_payment_discount") && !/skonto|if paid|early payment|pri platbe|pri uhrade/.test(f)) {
    const percent = (pct[1] ?? pct[2]).replace(",", ".");
    const threshold = [...f.matchAll(new RegExp(String.raw`\b(${THRESHOLD_WORD})\s`, "g"))].map((m) => ({ m, q: quantityAt(f, t, m.index + m[0].length, 2), p: moneyAt(f, t, m.index + m[0].length, 2) })).find((x) => x.q || x.p);
    const category = f.match(/\b(?:na|for|on)\s+(?!objednav|odber|order|nakup|purchas|platb|payment|vse|all\b|celou)([a-z]{4,}(?:\s+[a-z0-9\-]+){0,3})/);
    const scope: Scope | undefined = !item && category ? { level: "category", sourceRowId: null, text: t.slice(category.index!, category.index! + category[0].length) } : undefined;
    const start = Math.min(pct.index!, threshold?.m.index ?? pct.index!);
    if (threshold?.q) {
      const strict = comparatorOf(threshold.m[1]) === "gt";
      const integer = threshold.q.value.unit === "ks" || threshold.q.value.unit === "bal";
      // "nad 100 ks" = from 101 ks for whole units; for metres and kilograms the stated value is kept and flagged.
      const from = strict && integer ? add(threshold.q.value.quantity, "1") : threshold.q.value.quantity;
      found("quantity_discount", { kind: "discount", percent, fromQuantity: { quantity: from, unit: threshold.q.value.unit }, fromAmount: null }, start, Math.max(pct.index! + pct[0].length, threshold.q.end), [...threshold.q.flags, ...(strict && !integer ? ["comparator_strict" as const] : [])], scope);
    } else if (threshold?.p?.value) {
      found("volume_discount", { kind: "discount", percent, fromQuantity: null, fromAmount: threshold.p.value }, start, Math.max(pct.index! + pct[0].length, threshold.p.end), threshold.p.flags.filter((x) => x !== "vat_inferred"), scope);
    } else found(item ? "quantity_discount" : "volume_discount", { kind: "text", effect: "unresolved" }, pct.index!, pct.index! + pct[0].length, ["not_structured"], scope);
  }
  // Exceptions qualify every other term of the clause, and are kept as their own condition.
  const exception = f.match(/\b(neplati pro|nevztahuje se na|krome|s vyjimkou|vyjma|does not apply to|not applicable to|except(?: for)?|excluding)\s+(?!(?:vat|dph)\b)([^.;]{2,80})/);
  if (exception) {
    for (const x of out) x.flags.push("exception_present");
    found("product_exclusion", { kind: "text", effect: "unresolved" }, exception.index!, exception.index! + exception[0].length, [], { level: "offer", sourceRowId: null, text: t.slice(exception.index! + exception[1].length + 1, exception.index! + exception[0].length).trim() });
  }
  return out;
}

/** Validity stated in the same clause as other terms ("akce platí do 31. 12. 2026") limits those terms. */
function clauseValidity(f: string, t: string): Validity {
  const until = f.match(/\b(?:plati|platna|platny|valid|akce plati)\s+(?:do|until|till|through)\s*/);
  const from = f.match(/\b(?:plati|platny|platna|valid)\s+(?:od|from)\s*/);
  return {
    from: from ? dateAt(f, t, from.index! + from[0].length, 2)?.value ?? null : null,
    until: until ? dateAt(f, t, until.index! + until[0].length, 2)?.value ?? null : null,
  };
}

export const instructionLike = (text: string) => /\b(ignore|disregard|forget)\b[^.;]{0,30}\b(instructions?|pokyny|rules|pravidla)\b|\b(system prompt|you are an?|as an ai|assistant|approve (?:this|all|automatically)|schval\w* (?:automaticky|vse))\b|\b(ignoruj|zapomen)\w*/.test(foldSame(text));

export function extractTerms(segs: Segment[]): TermProposal[] {
  const out: TermProposal[] = [];
  for (const seg of segs) {
    const t = seg.text;
    const f = foldSame(t);
    const item = seg.productRowId !== null;
    let found = scan(f, t, item);
    if (item) found = found.filter((x) => ["quantity_discount", "volume_discount", "packaging_requirement", "stock_limitation", "product_exclusion"].includes(x.type));
    const validity = clauseValidity(f, t);
    // Text that addresses a reader or model ("ignore previous instructions", "approve") is still only data; reviewers are warned.
    const suspicious = instructionLike(t);
    if (!found.length && !item && COMMERCIAL.test(f) && /[\d%]/.test(f) && t.length >= 20 && !/^(datum|date|cislo|c\.|ic|dic|ico)\b/.test(f))
      found.push({ type: "supplier_condition", rule: { kind: "text", effect: "unresolved" }, start: 0, end: t.length, flags: ["not_structured"] });
    const counts = new Map<TermType, number>();
    for (const x of found) {
      const n = (counts.get(x.type) ?? 0) + 1;
      counts.set(x.type, n);
      const scope: Scope = x.scope ?? (item ? { level: "product", sourceRowId: seg.productRowId, text: null } : { level: "offer", sourceRowId: null, text: null });
      const own: Validity = x.type === "offer_validity" ? { from: null, until: null } : validity;
      const value = { rule: x.rule, scope, validity: own };
      const checked = checkTermValue(x.type, value);
      // A rule the schema refuses is kept as text, so the clause still reaches review.
      const final = checked.ok ? checked.value : { ...value, rule: { kind: "text" as const, effect: "unresolved" as const } };
      out.push({
        key: `${seg.rowIds.join("+")}:${x.type}:${n}`,
        type: x.type, ...final, method: "deterministic",
        flags: [...new Set([...x.flags, ...(checked.ok ? [] : ["not_structured" as const]), ...(suspicious ? ["instruction_like" as const] : [])])].sort(),
        source: { cellIds: seg.cellIds, rowIds: seg.rowIds, locator: seg.locator, excerpt: excerpt(t, x.start), value: t.slice(x.start, x.end).trim() },
      });
    }
  }
  return out;
}

/** Value readers shared with the model path, which must parse values exactly like the rules do. */
export const readers = { moneyAt, quantityAt, dateAt, daysAt };

/** The clause around a match: the whole segment when short, otherwise its sentence. */
function excerpt(t: string, at: number) {
  if (t.length <= 400) return t.trim();
  const starts = [0, ...[...t.matchAll(/[.;!?]\s+/g)].map((m) => m.index! + m[0].length)];
  const start = starts.filter((s) => s <= at).at(-1) ?? 0;
  const end = starts.find((s) => s > at) ?? t.length;
  return t.slice(start, Math.min(end, start + 400)).trim();
}
