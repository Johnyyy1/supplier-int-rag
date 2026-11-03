import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { PermanentError, type ParsedCell, type ParsedDocument, type ParsedRow } from "../types.ts";
import { LIMITS } from "./limits.ts";

export const PDF_PARSER = { name: "pdfjs-layout", version: "6.5.438+si.1" };

interface Glyph {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Text-layer PDF parsing with layout reconstruction: text runs are grouped
 * into lines by baseline, and lines split into cells at wide horizontal gaps,
 * which recovers table columns in generated offers. Each cell keeps its page,
 * line and bounding box. Scanned PDFs have no text layer and are rejected as
 * needing OCR instead of being reported as empty.
 */
export async function parsePdf(bytes: Uint8Array): Promise<ParsedDocument> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (error) {
    await task.destroy();
    const name = (error as Error)?.name;
    if (name === "PasswordException")
      throw new PermanentError("encrypted", "PDF je chráněné heslem. Nahrajte nezabezpečenou verzi.");
    throw new PermanentError("malformed", "PDF se nepodařilo otevřít. Soubor je poškozený nebo není PDF.");
  }

  try {
    if (pdf.numPages > LIMITS.maxPdfPages)
      throw new PermanentError("too_large", `PDF má ${pdf.numPages} stran, limit je ${LIMITS.maxPdfPages}.`);
    const rows: ParsedRow[] = [];
    let characters = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const glyphs: Glyph[] = content.items
        .filter((item): item is TextItem => "str" in item && item.str.trim() !== "")
        .map((item) => ({
          text: item.str,
          x: item.transform[4],
          y: item.transform[5],
          width: item.width,
          height: Math.abs(item.transform[3]) || item.height || 10,
        }));
      characters += glyphs.reduce((sum, glyph) => sum + glyph.text.trim().length, 0);
      groupLines(glyphs).forEach((line, index) => {
        if (rows.length >= LIMITS.maxRows)
          throw new PermanentError("too_large", `PDF obsahuje více než ${LIMITS.maxRows} řádků textu.`);
        const rowId = `r${rows.length + 1}`;
        const cells: ParsedCell[] = splitCells(line).map((cell, column) => ({
          id: `${rowId}c${column + 1}`,
          text: cell.text.slice(0, LIMITS.maxCellChars),
          x: Math.round(cell.x),
          locator: {
            kind: "pdf",
            page: pageNumber,
            row: index + 1,
            bbox: [cell.x, cell.y, cell.x + cell.width, cell.y + cell.height].map((v) => Math.round(v * 10) / 10) as [
              number,
              number,
              number,
              number,
            ],
          },
        }));
        rows.push({ id: rowId, section: `Strana ${pageNumber}`, cells });
      });
      page.cleanup();
    }
    if (characters < LIMITS.minPdfCharsPerPage * pdf.numPages)
      throw new PermanentError(
        "ocr_required",
        "PDF nemá použitelnou textovou vrstvu (pravděpodobně jde o sken). Rozpoznání textu (OCR) zatím není podporováno.",
      );
    return {
      format: "pdf",
      parser: PDF_PARSER.name,
      parserVersion: PDF_PARSER.version,
      rows,
      stats: { pages: pdf.numPages, characters },
      warnings: [],
    };
  } finally {
    await task.destroy();
  }
}

/** Groups text runs sharing a baseline (within 40 % of the font height), top to bottom. */
export function groupLines(glyphs: Glyph[]): Glyph[][] {
  const lines: { y: number; height: number; glyphs: Glyph[] }[] = [];
  for (const glyph of [...glyphs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs(l.y - glyph.y) <= Math.max(l.height, glyph.height) * 0.4);
    if (line) line.glyphs.push(glyph);
    else lines.push({ y: glyph.y, height: glyph.height, glyphs: [glyph] });
  }
  return lines.sort((a, b) => b.y - a.y).map((l) => l.glyphs.sort((a, b) => a.x - b.x));
}

/** Splits a line at gaps wider than ~1.2 font heights, the spacing between table columns. */
export function splitCells(line: Glyph[]): Glyph[] {
  const cells: Glyph[] = [];
  for (const glyph of line) {
    const last = cells.at(-1);
    const gap = last ? glyph.x - (last.x + last.width) : Infinity;
    if (last && gap < glyph.height * 1.2) {
      const separator = gap > glyph.height * 0.15 && !last.text.endsWith(" ") && !glyph.text.startsWith(" ") ? " " : "";
      last.text += separator + glyph.text;
      last.width = glyph.x + glyph.width - last.x;
      last.height = Math.max(last.height, glyph.height);
    } else cells.push({ ...glyph });
  }
  return cells.map((cell) => ({ ...cell, text: cell.text.replace(/\s+/g, " ").trim() })).filter((cell) => cell.text);
}
