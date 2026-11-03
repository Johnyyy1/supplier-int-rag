import type { DocumentFormat } from "../types.ts";
import { LIMITS } from "./limits.ts";

/**
 * Verifies the bytes match the claimed format. The extension picks the
 * claim; the browser's MIME type is ignored. Returns an error message or null.
 */
export function checkSignature(bytes: Uint8Array, format: DocumentFormat): string | null {
  if (bytes.length === 0) return "Soubor je prázdný.";
  if (bytes.length > LIMITS.maxBytes) return "Soubor je větší než 25 MB.";
  if (format === "pdf") {
    // The header may follow a little junk, but must be near the start.
    const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
    return head.includes("%PDF-") ? null : "Soubor nemá hlavičku PDF. Nahrajte skutečný PDF dokument.";
  }
  if (format === "xlsx") {
    const zip = readZipDirectory(bytes);
    if (typeof zip === "string") return zip;
    const names = new Set(zip.map((entry) => entry.name));
    if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml"))
      return "Soubor není sešit XLSX. Starší formát XLS a jiné archivy nejsou podporované.";
    return null;
  }
  // CSV: text, so no NUL bytes (UTF-16 with a BOM is the one allowed exception).
  const sample = bytes.subarray(0, 64 * 1024);
  const utf16 = (sample[0] === 0xff && sample[1] === 0xfe) || (sample[0] === 0xfe && sample[1] === 0xff);
  if (!utf16 && sample.includes(0)) return "Soubor neobsahuje text CSV.";
  if (sample[0] === 0x50 && sample[1] === 0x4b) return "Soubor je archiv, ne CSV. Sešit Excelu nahrajte jako XLSX.";
  if (Buffer.from(sample.subarray(0, 5)).toString("latin1") === "%PDF-") return "Soubor je PDF, ne CSV.";
  return null;
}

export interface ZipEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
}

/** Reads the zip central directory without inflating anything. Returns entries or an error message. */
export function readZipDirectory(bytes: Uint8Array): ZipEntry[] | string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50) return "Soubor není platný archiv XLSX.";
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return "Archiv XLSX je poškozený (chybí adresář souborů).";
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || offset === 0xffffffff) return "Archiv XLSX je příliš velký (ZIP64 není podporován).";
  if (count > LIMITS.maxZipEntries) return "Archiv XLSX obsahuje příliš mnoho souborů.";
  const entries: ZipEntry[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50)
      return "Archiv XLSX je poškozený.";
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const name = Buffer.from(bytes.subarray(offset + 46, offset + 46 + nameLength)).toString("utf8");
    total += uncompressedSize;
    if (uncompressedSize === 0xffffffff || total > LIMITS.maxUncompressedBytes)
      return "Sešit XLSX je po rozbalení příliš velký.";
    entries.push({ name, compressedSize, uncompressedSize });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
