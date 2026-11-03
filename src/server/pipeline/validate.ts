import type { ItemProposal, OfferProposal } from "./extract/schema.ts";
import { compare, div, isNegative, mul, parseNumber, within } from "./numbers.ts";
import type { FieldEvidence, Issue, ParsedCell, ParsedDocument } from "./types.ts";
import {
  parseCurrency,
  parseDate,
  parseDeliveryDays,
  parsePackage,
  parseUnitAmount,
  parseVatBasis,
  parseVatRate,
  type BaseUnit,
} from "./units.ts";

/**
 * Turns model proposals into accepted data. The model only cites cells; every
 * value is read from the cited cell and parsed here (never by the model).
 * Citations to cells that do not exist are dropped, and anything missing,
 * ambiguous or inconsistent is kept as null with an issue for review.
 */

export interface NormalizedOffer {
  supplierNameText: string | null;
  offerDate: string | null;
  validUntil: string | null;
  currency: string | null;
  pricesIncludeVat: "excl" | "incl" | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  reviewStatus: "ok" | "needs_review";
  issues: Issue[];
  evidence: Record<string, FieldEvidence>;
}

export interface NormalizedItem {
  position: number;
  sourceRowId: string;
  description: string | null;
  manufacturer: string | null;
  mpn: string | null;
  supplierCode: string | null;
  ean: string | null;
  quantity: string | null;
  unit: BaseUnit | null;
  unitRaw: string | null;
  packageSize: string | null;
  packageUnit: BaseUnit | null;
  unitPrice: string | null;
  priceBasisQuantity: string | null;
  priceBasisUnit: BaseUnit | null;
  pricePerBaseUnit: string | null;
  totalPrice: string | null;
  currency: string | null;
  vatRate: string | null;
  priceIncludesVat: "excl" | "incl" | null;
  minimumOrderQuantity: string | null;
  deliveryTimeText: string | null;
  deliveryDays: number | null;
  reviewStatus: "ok" | "needs_review";
  issues: Issue[];
  evidence: Record<string, FieldEvidence>;
}

/** Fields whose loss makes a line unusable for comparison. */
const CRITICAL = new Set(["description", "quantity", "unit", "unit_price", "price_unit", "total_price", "currency"]);

class Grounder {
  cells = new Map<string, ParsedCell>();
  constructor(document: ParsedDocument) {
    for (const row of document.rows) for (const cell of row.cells) this.cells.set(cell.id, cell);
  }

  /**
   * Returns the cited cell, or records an issue when the citation points
   * nowhere. Models sometimes echo the whole prompt token (`r8c8@x609="…"`);
   * only the leading id counts. A literal value instead of an id is dropped.
   */
  ground(ref: string | null, field: string, issues: Issue[]): { text: string; cell: ParsedCell } | null {
    if (!ref?.trim()) return null;
    const cell = this.cells.get(ref.trim().match(/^\[?(r\d+c\d+)\b/)?.[1] ?? "");
    if (cell) return { text: cell.text, cell };
    issues.push({
      code: "source_not_found",
      field,
      severity: CRITICAL.has(field) ? "error" : "warning",
      message: `Citace „${ref.slice(0, 60)}“ neodkazuje na buňku dokumentu. Pole bylo zahozeno.`,
    });
    return null;
  }
}

const evidence = (
  kind: FieldEvidence["kind"],
  original: string | null,
  value: string | null,
  cell: ParsedCell | null,
  note?: string,
): FieldEvidence => ({ kind, original, value, cellId: cell?.id ?? null, locator: cell?.locator ?? null, ...(note ? { note } : {}) });

/** Parses a cited number; typed spreadsheet cells keep their exact value. */
function number(
  hit: { text: string; cell: ParsedCell } | null,
  field: string,
  issues: Issue[],
  critical: boolean,
): string | null {
  if (!hit) return null;
  const parsed = hit.cell.number !== undefined ? { ok: true as const, value: hit.cell.number } : parseNumber(hit.text);
  if (parsed.ok) {
    if (isNegative(parsed.value)) {
      issues.push({ code: "negative_value", field, severity: "error", message: `Záporná hodnota „${hit.text}“.` });
      return null;
    }
    return parsed.value;
  }
  issues.push(
    parsed.reason === "ambiguous"
      ? { code: "ambiguous_number", field, severity: "error", message: `„${hit.text}“ lze číst jako tisíce i desetinné číslo.` }
      : { code: "unparseable_number", field, severity: critical ? "error" : "warning", message: `„${hit.text}“ není číslo.` },
  );
  return null;
}

/** Offer-level fields. Pass the normalized items to apply the item-dependent checks. */
export function normalizeOffer(proposal: OfferProposal, document: ParsedDocument, items?: NormalizedItem[]): NormalizedOffer {
  const g = new Grounder(document);
  const issues: Issue[] = [];
  const ev: Record<string, FieldEvidence> = {};
  const text = (field: keyof OfferProposal) => {
    const hit = g.ground(proposal[field], field, issues);
    if (hit) ev[field] = evidence("extracted", hit.text, hit.text, hit.cell);
    return hit;
  };

  const supplier = text("supplier_name");
  const payment = text("payment_terms");
  const delivery = text("delivery_terms");

  const currencyHit = g.ground(proposal.currency, "currency", issues);
  let currency = parseCurrency(currencyHit?.text);
  if (currencyHit) ev.currency = evidence("extracted", currencyHit.text, currency, currencyHit.cell);
  // Per-line currency (a "Měna" column) counts when every priced line agrees.
  const lineCurrencies = new Set(items?.filter((item) => item.unitPrice).map((item) => item.currency));
  if (!currency && lineCurrencies.size === 1 && [...lineCurrencies][0]) {
    currency = [...lineCurrencies][0];
    ev.currency = evidence("inferred", null, currency, null, "Měna uvedená u všech položek.");
  } else if (currencyHit && !currency)
    issues.push({ code: "unknown_currency", field: "currency", severity: "error", message: `Měnu „${currencyHit.text}“ neznáme.` });
  else if (!currency)
    issues.push({ code: "missing_currency", field: "currency", severity: "error", message: "Dokument neuvádí měnu cen." });
  if (currency && lineCurrencies.size > 1)
    issues.push({ code: "unknown_currency", field: "currency", severity: "error", message: "Položky uvádějí různé měny." });

  const vatHit = g.ground(proposal.prices_vat, "prices_vat", issues);
  const pricesIncludeVat = parseVatBasis(vatHit?.text);
  if (vatHit) ev.prices_vat = evidence("extracted", vatHit.text, pricesIncludeVat, vatHit.cell);

  const dateField = (field: "offer_date" | "valid_until") => {
    const hit = g.ground(proposal[field], field, issues);
    if (!hit) return null;
    const value = hit.cell.date && hit.text === hit.cell.text ? hit.cell.date : parseDate(hit.text);
    ev[field] = evidence("extracted", hit.text, value, hit.cell);
    return { hit, value };
  };
  const offerDate = dateField("offer_date");
  const validity = dateField("valid_until");
  let validUntil = validity?.value ?? null;
  const days = validity && !validUntil ? validity.hit.text.match(/(\d+)\s*(dn|den|dní|dnů)/i) : null;
  if (days && offerDate?.value) {
    const date = new Date(`${offerDate.value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + Number(days[1]));
    validUntil = date.toISOString().slice(0, 10);
    ev.valid_until = evidence("derived", validity!.hit.text, validUntil, validity!.hit.cell, `${offerDate.value} + ${days[1]} dní`);
  } else if (validity && !validUntil)
    issues.push({ code: "invalid_date", field: "valid_until", severity: "warning", message: `Platnost „${validity.hit.text}“ není datum.` });
  if (offerDate && !offerDate.value)
    issues.push({ code: "invalid_date", field: "offer_date", severity: "warning", message: `„${offerDate.hit.text}“ není datum.` });

  if (items && !items.length)
    issues.push({ code: "no_items", severity: "error", message: "V dokumentu nebyly nalezeny žádné položky." });

  return {
    supplierNameText: supplier?.text ?? null,
    offerDate: offerDate?.value ?? null,
    validUntil,
    currency,
    pricesIncludeVat,
    paymentTerms: payment?.text ?? null,
    deliveryTerms: delivery?.text ?? null,
    reviewStatus: issues.some((i) => i.severity === "error") ? "needs_review" : "ok",
    issues,
    evidence: ev,
  };
}

function validEan(digits: string) {
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  const sum = [...digits.slice(0, -1)]
    .reverse()
    .reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

export function normalizeItems(
  proposals: ItemProposal[],
  document: ParsedDocument,
  offer: Pick<NormalizedOffer, "pricesIncludeVat" | "evidence">,
): NormalizedItem[] {
  const g = new Grounder(document);
  const rows = new Set(document.rows.map((row) => row.id));
  const seen = new Set<string>();
  const items: NormalizedItem[] = [];

  for (const proposal of proposals) {
    const rowId = proposal.row.trim();
    if (!rows.has(rowId) || seen.has(rowId)) continue; // unknown or repeated rows are model noise, not items
    seen.add(rowId);
    const issues: Issue[] = [];
    const ev: Record<string, FieldEvidence> = {};
    const hit = (field: keyof Omit<ItemProposal, "row">) => {
      const result = g.ground(proposal[field], field, issues);
      if (result) ev[field] = evidence("extracted", result.text, result.text, result.cell);
      return result;
    };

    const description = hit("description");
    if (!description)
      issues.push({ code: "missing_description", field: "description", severity: "error", message: "Položka nemá popis." });
    const manufacturer = hit("manufacturer");
    const mpn = hit("mpn");
    const supplierCode = hit("supplier_code");
    const eanHit = hit("ean");
    const eanDigits = eanHit ? (eanHit.cell.number ?? eanHit.text).replace(/\s/g, "") : null;
    let ean: string | null = null;
    if (eanDigits && /^\d+$/.test(eanDigits) && validEan(eanDigits)) ean = eanDigits;
    else if (eanHit) issues.push({ code: "unparseable_number", field: "ean", severity: "warning", message: `„${eanHit.text}“ není platný EAN.` });

    // Quantity, possibly with its unit in the same cell ("500 m"). A cited cell with no digits is not a quantity.
    let quantityHit = hit("quantity");
    if (quantityHit && !/\d/.test(quantityHit.text)) {
      delete ev.quantity;
      quantityHit = null;
    }
    const quantity = number(quantityHit, "quantity", issues, false);
    let unitHit = hit("unit");
    let unitParsed = parseUnitAmount(unitHit?.text ?? null);
    if (unitHit && !unitParsed.raw) {
      delete ev.unit; // no unit word at all, e.g. a price cell cited by mistake
      unitHit = null;
      unitParsed = parseUnitAmount(null);
    }
    const quantityUnit = quantityHit ? parseUnitAmount(quantityHit.text) : null;
    const unit = unitParsed.unit ?? quantityUnit?.unit ?? null;
    const unitRaw = unitHit?.text ?? (quantityUnit?.unit ? quantityHit!.text : null);
    if (unitHit && !unitParsed.unit)
      issues.push({ code: "unknown_unit", field: "unit", severity: "error", message: `Jednotku „${unitHit.text}“ neznáme; množství nelze porovnat.` });
    if (ev.quantity) ev.quantity.value = quantity;
    if (ev.unit) ev.unit.value = unitParsed.unit;

    const packageHit = hit("package_size");
    let packageParsed = packageHit ? parsePackage(packageHit.text) : null;
    if (ev.package_size) ev.package_size.value = packageParsed?.quantity ?? null;

    // Price and what it is quoted per.
    const priceHit = hit("unit_price");
    const unitPrice = number(priceHit, "unit_price", issues, true);
    if (ev.unit_price) ev.unit_price.value = unitPrice;
    if (!priceHit)
      issues.push({ code: "missing_price", field: "unit_price", severity: "error", message: "Cena není uvedena." });

    let basisHit = hit("price_unit");
    let basis = basisHit ? parseUnitAmount(basisHit.text) : null;
    if (basisHit && !basis?.raw) {
      delete ev.price_unit; // e.g. a "Cena bez DPH" header: says nothing about the unit
      basisHit = null;
      basis = null;
    }
    if (basisHit && !basis?.unit) {
      issues.push({ code: "unknown_unit", field: "price_unit", severity: "error", message: `Cenovou jednotku „${basisHit.text}“ neznáme.` });
      basis = null;
    }
    if (basis && ev.price_unit) ev.price_unit.value = `${basis.quantity ?? "1"} ${basis.unit}`;
    if (!basisHit && unit) {
      basis = { quantity: null, unit, raw: null };
      ev.price_unit = evidence("inferred", null, `1 ${unit}`, ev.unit ? g.cells.get(ev.unit.cellId!) ?? null : null, "Cena se vztahuje k měrné jednotce položky.");
    }
    if (!basisHit && !unit && priceHit)
      issues.push({ code: "missing_unit", field: "price_unit", severity: "error", message: "Není jasné, k jaké jednotce se cena vztahuje." });
    // "bal (50 ks)": the unit cell itself states the package content.
    const unitCell = basisHit ?? unitHit;
    if (!packageParsed?.quantity && unitCell && parsePackage(unitCell.text).quantity) {
      packageParsed = parsePackage(unitCell.text);
      ev.package_size = evidence("extracted", unitCell.text, packageParsed.quantity, unitCell.cell);
    }
    const packageSize = packageParsed?.quantity ?? null;
    const priceBasisQuantity = basis?.unit ? (basis.quantity ?? "1") : null;
    const priceBasisUnit = basis?.unit ?? null;

    // Derived, never extracted: price per one base unit.
    let pricePerBaseUnit: string | null = null;
    if (unitPrice && priceBasisQuantity && compare(priceBasisQuantity, "0") > 0) {
      pricePerBaseUnit = div(unitPrice, priceBasisQuantity, 6);
      if (priceBasisQuantity !== "1")
        ev.price_per_base_unit = evidence("derived", null, pricePerBaseUnit, null, `${unitPrice} / ${priceBasisQuantity} ${priceBasisUnit}`);
    }

    let totalHit = hit("total_price");
    if (totalHit && !quantity) {
      // A line total needs a quantity; without one this is usually a VAT-inclusive or list price column.
      issues.push({ code: "price_inconsistent", field: "total_price", severity: "warning", message: `„${totalHit.text}“ nelze ověřit jako celkovou cenu, položka nemá množství. Hodnota nebyla převzata.` });
      delete ev.total_price;
      totalHit = null;
    }
    const totalPrice = number(totalHit, "total_price", issues, false);
    if (ev.total_price) ev.total_price.value = totalPrice;
    // Internal consistency: quantity × price per basis = total, when units agree.
    if (quantity && unitPrice && totalPrice && priceBasisQuantity && unit && unit === priceBasisUnit) {
      const expected = div(mul(quantity, unitPrice), priceBasisQuantity, 4);
      const tolerance = compare(mul(totalPrice, "0.001"), "0.05") > 0 ? mul(totalPrice, "0.001") : "0.05";
      if (!within(expected, totalPrice, tolerance))
        issues.push({
          code: "price_inconsistent",
          field: "total_price",
          severity: "error",
          message: `${quantity} × ${unitPrice} / ${priceBasisQuantity} = ${expected}, dokument uvádí ${totalPrice}.`,
        });
      else ev.total_price.note = `Ověřeno: ${quantity} × ${unitPrice} / ${priceBasisQuantity} = ${expected}`;
    }

    const currencyHit = hit("currency");
    let currency = parseCurrency(currencyHit?.text) ?? parseCurrency(priceHit?.text) ?? parseCurrency(totalHit?.text);
    if (ev.currency) ev.currency.value = currency;
    // A spreadsheet number format such as '#,##0.00 "Kč"' states the currency of the price cell.
    if (!currency && priceHit?.cell.numFmt && parseCurrency(priceHit.cell.numFmt)) {
      currency = parseCurrency(priceHit.cell.numFmt);
      ev.currency = evidence("extracted", priceHit.cell.numFmt, currency, priceHit.cell, "Formát čísla buňky s cenou.");
    }

    const vatHit = hit("vat");
    let vatRate = vatHit ? parseVatRate(vatHit.text) : null;
    let priceIncludesVat = vatHit ? parseVatBasis(vatHit.text) : null;
    if (vatHit && ev.vat) ev.vat.value = [vatRate && `${vatRate} %`, priceIncludesVat].filter(Boolean).join(", ") || null;
    if (!priceIncludesVat && offer.pricesIncludeVat) {
      priceIncludesVat = offer.pricesIncludeVat;
      const source = offer.evidence.prices_vat;
      ev.price_includes_vat = {
        ...(source ?? evidence("inferred", null, null, null)),
        kind: "inferred",
        value: priceIncludesVat,
        note: "Převzato z prohlášení dokumentu o DPH.",
      };
    }
    if (vatRate && Number(vatRate) > 30) vatRate = null;

    const moq = number(hit("moq"), "moq", issues, false);
    if (ev.moq) ev.moq.value = moq;
    const deliveryHit = hit("delivery_time");
    const deliveryDays = parseDeliveryDays(deliveryHit?.text);
    if (ev.delivery_time) ev.delivery_time.value = deliveryDays === null ? null : String(deliveryDays);

    for (const [field, item] of Object.entries(ev))
      if (item.cellId && g.cells.get(item.cellId)?.formula && ["unit_price", "total_price", "quantity"].includes(field))
        issues.push({
          code: "formula_value",
          field,
          severity: "warning",
          message: "Hodnota pochází ze vzorce; použita je poslední hodnota uložená Excelem.",
        });

    items.push({
      position: items.length + 1,
      sourceRowId: rowId,
      description: description?.text ?? null,
      manufacturer: manufacturer?.text ?? null,
      mpn: mpn?.text ?? null,
      supplierCode: supplierCode?.text ?? null,
      ean,
      quantity,
      unit,
      unitRaw,
      packageSize,
      packageUnit: packageParsed?.unit ?? null,
      unitPrice,
      priceBasisQuantity,
      priceBasisUnit,
      pricePerBaseUnit,
      totalPrice,
      currency,
      vatRate,
      priceIncludesVat,
      minimumOrderQuantity: moq,
      deliveryTimeText: deliveryHit?.text ?? null,
      deliveryDays,
      reviewStatus: issues.some((i) => i.severity === "error") ? "needs_review" : "ok",
      issues,
      evidence: ev,
    });
  }
  return items;
}
