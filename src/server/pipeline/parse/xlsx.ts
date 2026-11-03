import ExcelJS from "exceljs";
import { numberToDecimal } from "../numbers.ts";
import { PermanentError, type ParsedCell, type ParsedDocument, type ParsedRow } from "../types.ts";
import { LIMITS } from "./limits.ts";
import { readZipDirectory } from "./signature.ts";

export const XLSX_PARSER = { name: "exceljs", version: "4.4.0+si.1" };

type Value = ExcelJS.CellValue;

/** Cell value → display text plus exact typed number/date. Formulas use Excel's cached result. */
function describe(value: Value): Pick<ParsedCell, "text" | "number" | "date" | "formula"> | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return { text: numberToDecimal(value), number: numberToDecimal(value) };
  if (typeof value === "string") return value.trim() ? { text: value.trim() } : null;
  if (typeof value === "boolean") return { text: value ? "ANO" : "NE" };
  if (value instanceof Date) {
    const iso = value.toISOString().slice(0, 10);
    return { text: iso, date: iso };
  }
  if ("richText" in value) return describe(value.richText.map((part) => part.text).join(""));
  if ("hyperlink" in value) return describe(typeof value.text === "string" ? value.text : null);
  if ("formula" in value || "sharedFormula" in value) {
    const cached = describe((value as { result?: Value }).result ?? null);
    return cached ? { ...cached, formula: true } : null;
  }
  if ("error" in value) return { text: String(value.error) };
  return null;
}

export async function parseXlsx(bytes: Uint8Array): Promise<ParsedDocument> {
  const zip = readZipDirectory(bytes);
  if (typeof zip === "string") throw new PermanentError("malformed", zip);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    throw new PermanentError("malformed", "Sešit XLSX se nepodařilo otevřít. Soubor může být poškozený nebo chráněný heslem.");
  }

  const rows: ParsedRow[] = [];
  const warnings: string[] = [];
  const sheets: string[] = [];
  let characters = 0;
  let formulas = 0;
  workbook.eachSheet((sheet) => {
    if (sheet.state !== "visible") {
      warnings.push(`Skrytý list „${sheet.name}“ byl vynechán.`);
      return;
    }
    sheets.push(sheet.name);
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= LIMITS.maxRows)
        throw new PermanentError("too_large", `Sešit má více než ${LIMITS.maxRows} neprázdných řádků.`);
      const rowId = `r${rows.length + 1}`;
      const cells: ParsedCell[] = [];
      row.eachCell({ includeEmpty: false }, (cell, column) => {
        if (column > LIMITS.maxColumns) return;
        if (cell.isMerged && cell.master !== cell) return; // merged area: keep the top-left value once
        const described = describe(cell.value);
        if (!described) return;
        if (described.formula) formulas++;
        characters += described.text.length;
        cells.push({
          id: `${rowId}c${column}`,
          ...described,
          text: described.text.slice(0, LIMITS.maxCellChars),
          ...(cell.numFmt && cell.numFmt !== "General" ? { numFmt: cell.numFmt } : {}),
          locator: { kind: "xlsx", sheet: sheet.name, cell: cell.address },
        });
      });
      if (cells.length) rows.push({ id: rowId, section: `List ${sheet.name}`, cells });
    });
  });
  if (formulas)
    warnings.push(
      `${formulas} buněk obsahuje vzorce. Použity jsou hodnoty, které Excel naposledy uložil; přepočet neproběhl.`,
    );
  if (!rows.length) throw new PermanentError("empty_document", "Sešit neobsahuje žádná data na viditelných listech.");
  return {
    format: "xlsx",
    parser: XLSX_PARSER.name,
    parserVersion: XLSX_PARSER.version,
    rows,
    stats: { sheets, characters },
    warnings,
  };
}
