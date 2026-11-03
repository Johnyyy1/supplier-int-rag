import type { SourceLocator } from "../../lib/domain/types.ts";

export type { SourceLocator };
export type DocumentFormat = "pdf" | "xlsx" | "csv";

/**
 * Shared intermediate representation for every format. Rows and cells get
 * short stable ids (`r12`, `r12c3`) that the model cites; each cell keeps its
 * real source location, so any extracted value can be traced back.
 */
export interface ParsedCell {
  id: string;
  text: string;
  locator: SourceLocator;
  /** Exact decimal from a typed spreadsheet number cell, e.g. "1234.5". */
  number?: string;
  /** ISO date from a typed spreadsheet date cell. */
  date?: string;
  numFmt?: string;
  /** Formula cell: `text` is the cached result Excel last saved, which may be stale. */
  formula?: boolean;
  /** PDF only: left edge in points, to help align cells under headers. */
  x?: number;
}

export interface ParsedRow {
  id: string;
  /** "Strana 2", "List Ceník", "CSV": grouping shown to the model and the user. */
  section: string;
  cells: ParsedCell[];
}

export interface ParsedDocument {
  format: DocumentFormat;
  parser: string;
  parserVersion: string;
  rows: ParsedRow[];
  stats: { pages?: number; sheets?: string[]; encoding?: string; delimiter?: string; characters: number };
  warnings: string[];
}

export type IssueCode =
  | "missing_description"
  | "missing_price"
  | "missing_unit"
  | "unknown_unit"
  | "unparseable_number"
  | "ambiguous_number"
  | "negative_value"
  | "price_inconsistent"
  | "source_not_found"
  | "unknown_currency"
  | "missing_currency"
  | "invalid_date"
  | "formula_value"
  | "no_items"
  | "duplicate_row";

export interface Issue {
  code: IssueCode;
  field?: string;
  message: string;
  severity: "error" | "warning";
}

/**
 * Provenance for one field. `kind` separates what the document says
 * (`extracted`) from what we computed (`derived`) and what we assumed from
 * document-wide context (`inferred`).
 */
export interface FieldEvidence {
  kind: "extracted" | "derived" | "inferred";
  /** Verbatim text as it appears in the source. */
  original: string | null;
  /** Normalized value as stored, e.g. "1850.00", "m", "2026-11-30". */
  value: string | null;
  cellId: string | null;
  locator: SourceLocator | null;
  /** For derived values: how it was computed. */
  note?: string;
}

/** Thrown for documents that can never succeed; the job fails without retrying. */
export class PermanentError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
