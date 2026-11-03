import { PermanentError, type ParsedDocument, type ParsedRow } from "../types.ts";
import { LIMITS } from "./limits.ts";

export const CSV_PARSER = { name: "csv-rfc4180", version: "1.0.1" };

/** UTF-8 when valid, otherwise Windows-1250 (the usual Czech Excel export). BOMs are honored. */
export function decodeText(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1250").decode(bytes), encoding: "windows-1250" };
  }
}

/** RFC 4180 records: quoted fields, doubled quotes, line breaks inside quotes, CRLF or LF. */
export function splitRecords(text: string, delimiter: string, limit = Infinity): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === delimiter) {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      records.push(record);
      if (records.length >= limit) return records;
      record = [];
      field = "";
    } else field += char;
  }
  if (quoted) throw new PermanentError("malformed", "CSV obsahuje neuzavřené uvozovky.");
  if (field !== "" || record.length) {
    record.push(field);
    records.push(record);
  }
  return records;
}

/** Picks the delimiter that splits the first lines into the most consistent number of columns. */
export function detectDelimiter(text: string): string {
  let best = { delimiter: ";", score: -1 };
  for (const delimiter of [";", ",", "\t", "|"]) {
    const counts = splitRecords(text, delimiter, 30)
      .filter((r) => r.some((f) => f.trim()))
      .map((r) => r.length);
    const freq = new Map<number, number>();
    counts.forEach((c) => freq.set(c, (freq.get(c) ?? 0) + 1));
    const [mode, rows] = [...freq].sort((a, b) => b[1] - a[1])[0] ?? [1, 0];
    const score = mode > 1 ? rows * 1000 + mode : 0;
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}

export function parseCsv(bytes: Uint8Array): ParsedDocument {
  const { text, encoding } = decodeText(bytes);
  const clean = text.replace(/^﻿/, "");
  const delimiter = detectDelimiter(clean);
  const records = splitRecords(clean, delimiter, LIMITS.maxRows + 1);
  if (records.length > LIMITS.maxRows)
    throw new PermanentError("too_large", `CSV má ${records.length} řádků, limit je ${LIMITS.maxRows}.`);

  const rows: ParsedRow[] = [];
  let characters = 0;
  records.forEach((record, index) => {
    if (record.length > LIMITS.maxColumns)
      throw new PermanentError("too_large", `CSV má na řádku ${index + 1} více než ${LIMITS.maxColumns} sloupců.`);
    const rowId = `r${rows.length + 1}`;
    const cells = record
      .map((value, column) => ({ value: value.trim(), column }))
      .filter(({ value }) => value)
      .map(({ value, column }) => {
        characters += value.length;
        return {
          id: `${rowId}c${column + 1}`,
          text: value.slice(0, LIMITS.maxCellChars),
          locator: { kind: "csv" as const, row: index + 1, column: String(column + 1) },
        };
      });
    if (cells.length) rows.push({ id: rowId, section: "CSV", cells });
  });
  if (!rows.length) throw new PermanentError("empty_document", "CSV neobsahuje žádná data.");
  return {
    format: "csv",
    parser: CSV_PARSER.name,
    parserVersion: CSV_PARSER.version,
    rows,
    stats: { encoding, delimiter: delimiter === "\t" ? "tab" : delimiter, characters },
    warnings: [],
  };
}
