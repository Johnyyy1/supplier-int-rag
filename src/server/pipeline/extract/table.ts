import type { ParsedCell, ParsedDocument } from "../types.ts";
import { ItemProposal } from "./schema.ts";

/**
 * Deterministic item extraction for documents whose line-item table has a
 * recognized header. It produces the same cell citations the model would, so
 * validation, provenance and review work unchanged. It is deliberately
 * strict: any column, row or section it cannot explain returns null and the
 * caller falls back to model extraction. It never guesses a mapping.
 *
 * Based on the header mapper from 2307b7c, extended to text PDFs (columns
 * matched by x position) and with explicit end-of-table handling.
 */
export const TABLE_MAPPER_VERSION = "table-map@2026-12-13.1";

type Field = keyof Omit<ItemProposal, "row">;

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const HEADERS: Record<string, Field> = {
  kod: "supplier_code", "kod dodavatele": "supplier_code", "supplier code": "supplier_code",
  nazev: "description", popis: "description", description: "description", "product description": "description",
  vyrobce: "manufacturer", manufacturer: "manufacturer",
  "obj. cislo": "mpn", typ: "mpn", mpn: "mpn",
  ean: "ean",
  mj: "unit", jednotka: "unit", unit: "unit",
  mnozstvi: "quantity", quantity: "quantity",
  "cena za mj": "unit_price", "cena/mj": "unit_price", "cena bez dph": "unit_price", "unit price": "unit_price",
  "cena za": "price_unit", "price unit": "price_unit",
  celkem: "total_price", "line total": "total_price",
  mena: "currency", currency: "currency",
  "min. odber": "moq", moq: "moq",
  dostupnost: "delivery_time", "dodaci lhuta": "delivery_time", dodani: "delivery_time", "lead time": "delivery_time",
};
/** Columns that carry no purchasing field: line numbers and VAT-inclusive duplicates of the net price. */
const IGNORED = new Set(["c.", "c", "pol.", "poradi", "#", "cena s dph"]);
/** "Cena/MJ", "Cena za MJ": the header itself states that the price is quoted per the line's MJ. */
const PRICE_PER_MJ = new Set(["cena za mj", "cena/mj"]);
const TOTAL_ROW = /^(celkem|soucet|mezisoucet|total|subtotal)\b/;
/** Max distance in points between a PDF header's left edge and a value's left edge in the same column. */
const PDF_TOLERANCE = 6;

export interface TableMapping {
  section: string;
  headerRow: string;
  columns: Record<string, Field | "ignored">;
}

export interface TableResult {
  proposals: ItemProposal[];
  mappings: TableMapping[];
}

const emptyProposal = (row: string): ItemProposal =>
  Object.fromEntries(Object.keys(ItemProposal.shape).map((key) => [key, key === "row" ? row : null])) as ItemProposal;

const columnNumber = (cell: ParsedCell) => Number(cell.id.slice(cell.id.lastIndexOf("c") + 1));

export function tableItems(document: ParsedDocument): TableResult | null {
  const proposals: ItemProposal[] = [];
  const mappings: TableMapping[] = [];
  const pdf = document.format === "pdf";

  for (const section of new Set(document.rows.map((row) => row.section))) {
    const rows = document.rows.filter((row) => row.section === section);
    const headers = rows.filter(
      (row) => row.cells.some((c) => HEADERS[fold(c.text)] === "description") && row.cells.some((c) => HEADERS[fold(c.text)] === "unit_price"),
    );
    // A section without a header is fine only if nothing in it could be an item row (title, key/value terms).
    if (!headers.length) {
      if (rows.some((row) => row.cells.length >= 3)) return null;
      continue;
    }
    if (headers.length > 1) return null;
    const header = headers[0];

    const columns: { cell: ParsedCell; field: Field | "ignored" }[] = [];
    for (const cell of header.cells) {
      const folded = fold(cell.text);
      const field = IGNORED.has(folded) ? "ignored" : HEADERS[folded];
      if (!field) return null; // unknown column: its meaning must not be guessed
      if (field !== "ignored" && columns.some((c) => c.field === field)) return null;
      columns.push({ cell, field });
    }
    if (pdf && columns.some((c) => c.cell.x === undefined)) return null;
    const pricePerMj = header.cells.some((c) => PRICE_PER_MJ.has(fold(c.text))) && columns.some((c) => c.field === "unit");
    const columnOf = (cell: ParsedCell) =>
      pdf
        ? columns.find((c) => Math.abs(c.cell.x! - (cell.x ?? Infinity)) <= PDF_TOLERANCE)
        : columns.find((c) => columnNumber(c.cell) === columnNumber(cell));

    let ended = false;
    for (const row of rows.slice(rows.indexOf(header) + 1)) {
      const isTotal = row.cells.some((c) => TOTAL_ROW.test(fold(c.text)));
      // Notes, totals and terms after the table end it. Anything table-like after that is unexplained.
      if (row.cells.length < 3 || isTotal) {
        ended = true;
        continue;
      }
      if (ended) return null;
      const proposal = emptyProposal(row.id);
      for (const cell of row.cells) {
        const column = columnOf(cell);
        if (!column) return null; // value outside every known column
        if (column.field === "ignored") continue;
        if (proposal[column.field]) return null; // two values in one column: layout not understood
        proposal[column.field] = cell.id;
      }
      if (!proposal.description) return null;
      if (pricePerMj && !proposal.price_unit) proposal.price_unit = proposal.unit;
      proposals.push(proposal);
    }
    mappings.push({ section, headerRow: header.id, columns: Object.fromEntries(columns.map((c) => [c.cell.text, c.field])) });
  }
  return proposals.length ? { proposals, mappings } : null;
}
