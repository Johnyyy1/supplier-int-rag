import { formatLocator } from "../format.ts";
import type { ComparisonRow, EvaluatedOffer, OfferState } from "./comparison";
import type { Supplier } from "./types";

const STATE_LABEL: Record<OfferState, string> = {
  comparable: "ověřeno",
  pending_match: "shoda čeká na kontrolu",
  expired: "prošlá nabídka",
  missing_price: "cena neuvedena",
  incompatible_unit: "nesrovnatelná jednotka",
  foreign_currency: "chybí kurz",
  alternative: "možná alternativa",
  rejected: "shoda zamítnuta",
};

const ROW_STATUS_LABEL: Record<ComparisonRow["status"], string> = {
  verified: "Ověřeno",
  needs_review: "Ke kontrole",
  incomplete: "Neúplné",
  unmatched: "Nespárováno",
};

const decimal = (value: number) => value.toFixed(2).replace(".", ",");

/** Quote for CSV and neutralize spreadsheet formula triggers from supplier-provided text. */
function cell(value: string | number | null) {
  if (value === null) return "";
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[;"\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function offerSource(offer: EvaluatedOffer) {
  const price = offer.line.evidence.find((evidence) => evidence.fieldName === "Cena") ?? offer.line.evidence[0];
  return price ? `${offer.supplier.shortName}: ${formatLocator(price.sourceLocator)}` : "";
}

/**
 * Semicolon and decimal comma with a BOM: what Excel expects in the Czech
 * locale. Unknown values stay empty, never 0.
 */
export function comparisonToCsv(rows: ComparisonRow[], suppliers: Supplier[], analysisDate: string) {
  const header = [
    "Produkt",
    "Výrobce",
    "Označení výrobce",
    "EAN",
    "Požadované množství",
    "Jednotka",
    ...suppliers.flatMap((supplier) => [`${supplier.shortName} – Kč/jedn. bez DPH`, `${supplier.shortName} – stav`]),
    "Nejnižší srovnatelná cena",
    "Dodavatel nejnižší ceny",
    "Rozdíl cen (%)",
    "Stav položky",
    "Neznámé údaje",
    "Zdroje",
    "Datum analýzy",
  ];

  const lines = rows.map((row) => {
    const unknowns = new Set(row.offers.flatMap((offer) => offer.unknowns.map((u) => `${offer.supplier.shortName}: ${u}`)));
    return [
      row.product.canonicalName,
      row.product.manufacturer,
      row.product.manufacturerPartNumber,
      row.product.ean,
      row.requirement.requiredQuantity,
      row.requirement.requiredUnit,
      ...suppliers.flatMap((supplier) => {
        const offer = row.offers.find((candidate) => candidate.supplier.id === supplier.id);
        if (!offer) return [null, "nenabízí"];
        return [offer.unitPrice === null ? null : decimal(offer.unitPrice), STATE_LABEL[offer.state]];
      }),
      row.best?.unitPrice == null ? null : decimal(row.best.unitPrice),
      row.best?.supplier.shortName ?? null,
      row.spreadPercent === null ? null : decimal(row.spreadPercent),
      ROW_STATUS_LABEL[row.status],
      [...unknowns].join(" | "),
      row.offers.map(offerSource).join(" | "),
      analysisDate,
    ]
      .map(cell)
      .join(";");
  });

  return `﻿${[header.map(cell).join(";"), ...lines].join("\r\n")}\r\n`;
}
