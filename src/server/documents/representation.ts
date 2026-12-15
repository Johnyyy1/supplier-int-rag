import { formatLocator } from "../../lib/format.ts";
import type { ParsedCell, ParsedDocument, ParsedRow } from "../pipeline/types.ts";

/**
 * Versioned structural representation of a parsed document (M2.2): sections
 * (pages, sheets), headings, paragraphs, key-value blocks and tables with
 * their header cells, rows and cell references. Derived deterministically
 * from `extraction_runs.parsed`, so it can always be rebuilt; the version
 * string changes whenever the rules below change.
 */
export const REPRESENTATION_VERSION = "docrep@2026-12-15.1";
export const CHUNKER_VERSION = "chunk@2026-12-13.1";

export interface CellRef { id: string; text: string; header: string | null; locator: string; /** Spreadsheet/CSV column, or PDF x position: aligns a cell with its header. */ col: string | number | null }
export interface BlockRow { rowId: string; cells: CellRef[] }
export interface Block {
  id: string;
  kind: "heading" | "paragraph" | "key_value" | "table";
  section: string;
  /** Nearest heading above the block in its section. */
  heading: string | null;
  rows: BlockRow[];
  /** Tables only: the header row, whose texts label each column. */
  header: BlockRow | null;
  text: string;
}
export interface DocumentRepresentation {
  version: string;
  format: ParsedDocument["format"];
  sections: { name: string; blocks: Block[] }[];
  stats: { blocks: number; tables: number; paragraphs: number; rows: number };
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const rowText = (row: ParsedRow) => row.cells.map((c) => clean(c.text)).filter(Boolean).join(" ");
const numeric = (s: string) => /\d/.test(s) && /^[\d\s.,%/\-–+()kKčcCzZ€$]*$/.test(s.replace(/(kč|czk|eur|ks|m|bal)/gi, ""));
const looksHeader = (row: ParsedRow) => row.cells.length >= 3 && row.cells.filter((c) => !/\d/.test(c.text)).length >= Math.ceil(row.cells.length * 0.7);
const column = (cell: ParsedCell) => (cell.locator.kind === "xlsx" ? cell.locator.cell.replace(/\d+$/, "") : cell.locator.kind === "csv" ? cell.locator.column : cell.x ?? null);
const ref = (cell: ParsedCell, header: string | null = null): CellRef => ({ id: cell.id, text: clean(cell.text), header, locator: formatLocator(cell.locator), col: column(cell) });
const sentenceEnd = (s: string) => /[.!?:;]$/.test(s.trim());
const isHeading = (text: string) => text.length <= 70 && !/\d|zdarma|free shipping|free delivery/i.test(text) && !sentenceEnd(text) && /^[\p{Lu}\d]/u.test(text) && !/,\s/.test(text) && !/:\s/.test(text);

export function buildRepresentation(parsed: ParsedDocument): DocumentRepresentation {
  const bySection = new Map<string, ParsedRow[]>();
  for (const row of parsed.rows) bySection.set(row.section, [...(bySection.get(row.section) ?? []), row]);
  let n = 0;
  const sections = [...bySection].map(([name, rows]) => {
    const blocks: Block[] = [];
    let heading: string | null = null;
    let header: BlockRow | null = null;
    const push = (kind: Block["kind"], blockRows: BlockRow[], text: string, h: BlockRow | null = null) => {
      // Consecutive rows of one kind form one block (a table's rows, a run of key-value lines, a wrapped paragraph).
      const last = blocks.at(-1);
      if (last && last.kind === kind && kind !== "heading" && (kind !== "table" || last.header === h) && (kind !== "paragraph" || !sentenceEnd(last.text) || /^[\p{Ll}]/u.test(text))) {
        last.rows.push(...blockRows);
        last.text = `${last.text} ${text}`.trim();
        return;
      }
      blocks.push({ id: `b${++n}`, kind, section: name, heading: kind === "heading" ? null : heading, rows: blockRows, header: h, text });
      if (kind === "heading") heading = text;
    };
    for (const row of rows) {
      const cells = row.cells.filter((c) => clean(c.text));
      if (!cells.length) continue;
      const text = rowText(row);
      if (cells.length >= 3) {
        // A header row starts a table; later rows with the same width belong to it, cell by cell under its labels.
        if (looksHeader(row) && (!header || header.cells.map((c) => c.text).join("|") !== cells.map((c) => clean(c.text)).join("|"))) {
          header = { rowId: row.id, cells: cells.map((c) => ref(c)) };
          blocks.push({ id: `b${++n}`, kind: "table", section: name, heading, rows: [], header, text: header.cells.map((c) => c.text).join(" | ") });
          continue;
        }
        if (looksHeader(row)) continue; // repeated header on a new page
        const labels = header?.cells ?? [];
        const labelled = cells.map((c) => ref(c, labelFor(c, labels, cells.indexOf(c))));
        push("table", [{ rowId: row.id, cells: labelled }], labelled.map((c) => (c.header ? `${c.header}: ${c.text}` : c.text)).join("; "), header);
        continue;
      }
      header = null;
      if (cells.length === 2 && clean(cells[0].text).length <= 40 && !numeric(cells[0].text)) {
        const label = clean(cells[0].text).replace(/:$/, "");
        push("key_value", [{ rowId: row.id, cells: [ref(cells[0]), ref(cells[1], label)] }], `${label}: ${clean(cells[1].text)}`);
        continue;
      }
      // "Dodací podmínky: doprava zdarma …" in one cell: the label is kept as the value's header, the cell id is unchanged.
      const kv = cells.length === 1 ? clean(cells[0].text).match(/^([^:]{2,40}):\s+(.+)$/) : null;
      if (kv && !/\d/.test(kv[1])) {
        push("key_value", [{ rowId: row.id, cells: [{ ...ref(cells[0], kv[1]), text: kv[2] }] }], `${kv[1]}: ${kv[2]}`);
        continue;
      }
      push(isHeading(text) ? "heading" : "paragraph", [{ rowId: row.id, cells: cells.map((c) => ref(c)) }], text);
    }
    return { name, blocks };
  });
  const all = sections.flatMap((s) => s.blocks);
  return {
    version: REPRESENTATION_VERSION, format: parsed.format, sections,
    stats: { blocks: all.length, tables: all.filter((b) => b.kind === "table").length, paragraphs: all.filter((b) => b.kind === "paragraph").length, rows: all.reduce((s, b) => s + b.rows.length, 0) },
  };
}

/** Column label: same spreadsheet/CSV column, or the nearest header starting left of a PDF cell; position as a last resort. */
function labelFor(cell: ParsedCell, labels: CellRef[], index: number) {
  const col = column(cell);
  if (typeof col === "string") return labels.find((l) => l.col === col)?.text ?? null;
  if (typeof col === "number") {
    const left = labels.filter((l) => typeof l.col === "number" && (l.col as number) <= col + 4).at(-1);
    if (left) return left.text;
  }
  return labels[index]?.text ?? null;
}

// --- segments for commercial-terms extraction -------------------------------------

/** A unit of text the commercial extractor reads: one paragraph, key-value line or table row, with exact cell references. */
export interface Segment { text: string; cellIds: string[]; rowIds: string[]; locator: string | null; productRowId: string | null; blockId: string }

export function segments(rep: DocumentRepresentation, itemRows: Set<string>): Segment[] {
  const out: Segment[] = [];
  for (const block of rep.sections.flatMap((s) => s.blocks)) {
    if (block.kind === "heading") continue;
    const units = block.kind === "paragraph" ? [block.rows] : block.rows.map((r) => [r]);
    for (const rows of units) {
      const cells = rows.flatMap((r) => r.cells);
      const last = cells.at(-1);
      const text = block.kind === "paragraph" ? block.text : block.kind === "key_value" ? `${last?.header ?? ""}: ${last?.text ?? ""}` : cells.map((c) => c.text).join(" | ");
      const product = rows.length === 1 && itemRows.has(rows[0].rowId) ? rows[0].rowId : null;
      out.push({ text, cellIds: cells.map((c) => c.id), rowIds: rows.map((r) => r.rowId), locator: cells[0]?.locator ?? null, productRowId: product, blockId: block.id });
    }
  }
  return out;
}

// --- chunks -------------------------------------------------------------------------

export interface Chunk {
  ordinal: number;
  kind: "text" | "table" | "key_value";
  section: string;
  heading: string | null;
  /** Indexed and embedded text: section and heading context, then the content. */
  text: string;
  rowIds: string[];
  /** Per row: its cells and readable location, so every citation resolves to the original. */
  refs: { rowId: string; cellIds: string[]; locator: string }[];
  identifiers: string[];
}

export interface ChunkOptions { maxChars: number; maxTableRows: number }
export const DEFAULT_CHUNKING: ChunkOptions = { maxChars: 900, maxTableRows: 12 };

/** A paragraph that qualifies the previous one must stay with it ("Neplatí pro…", "Except…"). */
const EXCEPTION_START = /^(neplat[ií]|nevztahuje|kromě|krome|s výjimkou|vyjma|výjimka|except|this does not|does not apply|not applicable|excluding)/i;

/**
 * Structure-aware chunking. Text chunks keep paragraphs whole under their
 * heading and never start with an exception clause; table chunks repeat
 * the column headers and never split a row, so a price stays with its
 * product and price basis; key-value runs (terms sheets) stay together.
 */
export function chunkRepresentation(rep: DocumentRepresentation, options: ChunkOptions = DEFAULT_CHUNKING): Chunk[] {
  const chunks: Chunk[] = [];
  const context = (section: string, heading: string | null) => `${section}${heading ? ` › ${heading}` : ""}`;
  const refsOf = (rows: BlockRow[]) => rows.map((r) => ({ rowId: r.rowId, cellIds: r.cells.map((c) => c.id), locator: r.cells[0]?.locator ?? "" }));
  const emit = (kind: Chunk["kind"], section: string, heading: string | null, body: string, rows: BlockRow[]) => {
    const text = `${context(section, heading)}\n${body}`;
    chunks.push({ ordinal: chunks.length, kind, section, heading, text, rowIds: rows.map((r) => r.rowId), refs: refsOf(rows), identifiers: identifiers(body) });
  };
  for (const section of rep.sections) {
    let open: { kind: "text" | "key_value"; heading: string | null; parts: string[]; rows: BlockRow[] } | null = null;
    const flush = () => { if (open?.rows.length) emit(open.kind, section.name, open.heading, open.parts.join("\n"), open.rows); open = null; };
    section.blocks.forEach((block, i) => {
      if (block.kind === "heading") {
        flush();
        // A heading with no content of its own below it is still document text: keep it as a chunk.
        const next = section.blocks[i + 1];
        if (!next || next.kind === "heading") emit("text", section.name, null, block.text, block.rows);
        return;
      }
      if (block.kind === "table") {
        flush();
        const head = block.header ? `${block.header.cells.map((c) => c.text).join(" | ")}\n` : "";
        for (let i = 0; i < block.rows.length;) {
          const rows: BlockRow[] = [];
          let size = head.length;
          while (i < block.rows.length && rows.length < options.maxTableRows) {
            const line = rowLine(block.rows[i]);
            if (rows.length && size + line.length > options.maxChars * 1.7) break;
            rows.push(block.rows[i++]);
            size += line.length + 1;
          }
          emit("table", section.name, block.heading, `${head}${rows.map(rowLine).join("\n")}`, rows);
        }
        return;
      }
      const kind = block.kind === "key_value" ? "key_value" : "text";
      const units: { text: string; rows: BlockRow[] }[] = kind === "key_value"
        ? block.rows.map((r) => ({ text: `${r.cells.at(-1)!.header ?? ""}: ${r.cells.at(-1)!.text}`, rows: [r] }))
        : [{ text: block.text, rows: block.rows }];
      for (const unit of units) {
        const glue = EXCEPTION_START.test(unit.text);
        const current = open as { kind: string; heading: string | null; parts: string[]; rows: BlockRow[] } | null;
        if (current && !glue && (current.kind !== kind || current.heading !== block.heading || current.parts.join("\n").length + unit.text.length > options.maxChars)) flush();
        if (!open) open = { kind, heading: block.heading, parts: [], rows: [] };
        open.parts.push(unit.text);
        open.rows.push(...unit.rows);
      }
    });
    flush();
  }
  return chunks;
}

const rowLine = (row: BlockRow) => row.cells.map((c) => (c.header ? `${c.header}: ${c.text}` : c.text)).join("; ");

/**
 * Codes worth exact lookup: tokens with a digit and at least four characters
 * (supplier codes, part numbers, EAN), upper-cased without separators.
 * Plain amounts, dates and short numbers are left out.
 */
export function identifiers(text: string): string[] {
  const out = new Set<string>();
  for (const [token] of text.matchAll(/[A-Za-z0-9][A-Za-z0-9\-/.]{2,}[A-Za-z0-9]/g)) {
    const key = token.toUpperCase().replace(/[-/.]/g, "");
    if (key.length < 4 || !/\d/.test(key)) continue;
    if (/^\d+$/.test(key) && !(key.length === 8 || (key.length >= 12 && key.length <= 14))) continue;
    if (/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(token) || /^\d{4}-\d{2}-\d{2}$/.test(token)) continue;
    out.add(key);
  }
  return [...out].sort();
}

/** Lowercase, diacritics removed: what full-text search and trigram matching compare. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
