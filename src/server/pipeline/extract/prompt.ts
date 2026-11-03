import type { ParsedDocument, ParsedRow } from "../types.ts";

export const PROMPT_VERSION = "offer-extract@2026-11-03.4";

const RULES = `You read supplier price offers and price lists (mostly Czech) that were parsed into rows and cells.
Each cell has an id like r12c3 (row 12, cell 3).

Rules:
- Answer every purchasing field with only the id of the cell that holds its value, e.g. "r12c3" (not its text or position), or null when the document does not state it. Never guess.
- Cite the cell with the value itself, not its column header. A header or note cell is right only when it carries the value for the line (e.g. a header "Cena za 100 m" as the price unit).`;

export const OFFER_SYSTEM = `${RULES}
Extract the offer-level fields of the document.
- "currency": a cell naming the currency of the prices, e.g. "Ceny v CZK" or "v Kč".
- "prices_vat": a statement or column header saying whether prices include VAT, e.g. "bez DPH" or a header "Cena bez DPH".`;

export const ITEMS_SYSTEM = `${RULES}
- The "row" field is a ROW id such as "r12", never a cell id such as "r12c3". All other item fields are CELL ids or null.
- Return one item per product or service line found in ROWS TO EXTRACT. Context rows only explain the columns; never return items from them.
- Skip header rows, subtotals, totals, VAT summaries and free-text notes.
- "quantity" only when the line states how many units are offered; price lists usually have none.
- "unit" is the unit of the quantity or of the line (MJ column). "price_unit" is what "unit_price" is quoted per; often the same MJ cell, sometimes a different basis such as "100 m".
- "total_price" is the stated line total for the quantity. A price including VAT ("Cena s DPH") is not a total.
- If the price is on request ("na dotaz") cite that cell; if the price cell is empty, unit_price is null.`;

const formatRow = (row: ParsedRow, pdf: boolean) =>
  `[${row.id} · ${row.section}] ${row.cells
    .map((cell) => `${cell.id}${pdf && cell.x !== undefined ? `@x${cell.x}` : ""}=${JSON.stringify(cell.text)}`)
    .join(" | ")}`;

const LAYOUT: Record<ParsedDocument["format"], string> = {
  pdf: "PDF. Cells are listed left to right with their horizontal position (@x, in points); cells at a similar x share a column. Empty cells are omitted.",
  xlsx: "Excel workbook. The cell number is the column number (c1 = column A). Empty cells are omitted.",
  csv: "CSV file. The cell number is the column number. Empty cells are omitted.",
};

export function offerPrompt(document: ParsedDocument): string {
  const rows = document.rows;
  const head = rows.slice(0, 40);
  const tail = rows.slice(Math.max(40, rows.length - 25));
  const pdf = document.format === "pdf";
  return [
    `Document: ${LAYOUT[document.format]}`,
    "BEGINNING OF DOCUMENT:",
    ...head.map((row) => formatRow(row, pdf)),
    ...(tail.length ? ["END OF DOCUMENT:", ...tail.map((row) => formatRow(row, pdf))] : []),
  ].join("\n");
}

export interface Chunk {
  rows: ParsedRow[];
  prompt: string;
}

/**
 * Splits the document into bounded prompts. Each carries the document head
 * and its own section head as read-only context, so column headers stay
 * visible on later pages without one huge prompt.
 */
export function itemChunks(document: ParsedDocument, maxRows = 35, maxChars = 7000): Chunk[] {
  const pdf = document.format === "pdf";
  const chunks: ParsedRow[][] = [];
  let current: ParsedRow[] = [];
  let size = 0;
  for (const row of document.rows) {
    const length = formatRow(row, pdf).length;
    if (current.length && (current.length >= maxRows || size + length > maxChars)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += length;
  }
  if (current.length) chunks.push(current);

  return chunks.map((rows) => {
    const inChunk = new Set(rows.map((row) => row.id));
    const section = rows[0].section;
    const context = [
      ...document.rows.slice(0, 12),
      ...document.rows.filter((row) => row.section === section).slice(0, 8),
    ].filter((row, index, all) => !inChunk.has(row.id) && all.findIndex((r) => r.id === row.id) === index);
    const prompt = [
      `Document: ${LAYOUT[document.format]}`,
      ...(context.length ? ["CONTEXT ROWS (do not extract items from these):", ...context.map((row) => formatRow(row, pdf))] : []),
      "ROWS TO EXTRACT:",
      ...rows.map((row) => formatRow(row, pdf)),
    ].join("\n");
    return { rows, prompt };
  });
}
