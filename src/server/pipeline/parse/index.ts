import { PermanentError, type DocumentFormat, type ParsedDocument } from "../types.ts";
import { parseCsv } from "./csv.ts";
import { checkSignature } from "./signature.ts";

/** Format → parser. Parsers load lazily so the web app never pulls in pdf.js or ExcelJS. */
export async function parseDocument(bytes: Uint8Array, format: DocumentFormat): Promise<ParsedDocument> {
  const problem = checkSignature(bytes, format);
  if (problem) throw new PermanentError("invalid_file", problem);
  if (format === "csv") return parseCsv(bytes);
  if (format === "xlsx") return (await import("./xlsx.ts")).parseXlsx(bytes);
  return (await import("./pdf.ts")).parsePdf(bytes);
}
