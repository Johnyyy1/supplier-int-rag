import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ItemProposal, OfferProposal } from "./extract/schema.ts";
import { itemChunks } from "./extract/prompt.ts";
import { decodeText, detectDelimiter, parseCsv, splitRecords } from "./parse/csv.ts";
import { parseDocument } from "./parse/index.ts";
import { groupLines, splitCells } from "./parse/pdf.ts";
import { checkSignature, readZipDirectory } from "./parse/signature.ts";
import type { ParsedDocument } from "./types.ts";
import { normalizeItems, normalizeOffer } from "./validate.ts";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../../eval/fixtures/${name}`, import.meta.url)));

test("CSV: quotes, delimiters and Czech encodings", () => {
  assert.deepEqual(splitRecords('a;"b;c";"say ""hi"""\r\n1;"two\nlines";3', ";"), [
    ["a", "b;c", 'say "hi"'],
    ["1", "two\nlines", "3"],
  ]);
  assert.equal(detectDelimiter("a,b,c\n1,2,3\n4,5,6"), ",");
  assert.equal(detectDelimiter("kód;cena\nA;1,5\nB;2,5"), ";");
  assert.equal(detectDelimiter("a\tb\n1\t2"), "\t");
  const cp1250 = new Uint8Array([0x4a, 0x69, 0x9a, 0x74, 0x69, 0xe8]); // "Jištič" in Windows-1250
  assert.deepEqual(decodeText(cp1250), { text: "Jištič", encoding: "windows-1250" });
  const parsed = parseCsv(fixture("elmat-katalog.csv"));
  assert.equal(parsed.stats.encoding, "windows-1250");
  assert.equal(parsed.rows[1].cells[1].text, "Kabel CYKY-J 3x2,5; buben 500 m");
  assert.deepEqual(parsed.rows[1].cells[5].locator, { kind: "csv", row: 2, column: "6" });
});

test("PDF: table rows and cells keep page, line and box", async () => {
  const pdf = await parseDocument(fixture("elektro-novak-nabidka.pdf"), "pdf");
  const row = pdf.rows.find((r) => r.cells.some((c) => c.text === "NV-10021"))!;
  assert.deepEqual(
    row.cells.map((c) => c.text),
    ["1", "NV-10021", "Kabel CYKY-J 3x2,5", "PRAKAB", "1-CYKY-J-3x2,5", "500 m", "100 m", "1 850,00", "9 250,00", "skladem"],
  );
  const locator = row.cells[7].locator;
  assert.equal(locator.kind, "pdf");
  assert.equal(locator.kind === "pdf" && locator.page, 1);
  assert.equal(locator.kind === "pdf" && locator.bbox?.length, 4);
  assert.ok(pdf.rows.some((r) => r.section === "Strana 2" && r.cells.some((c) => c.text === "NV-50018")));
  // Glyph runs on one baseline join; a wide gap starts a new cell.
  const glyph = (text: string, x: number, width: number) => ({ text, x, y: 100, width, height: 10 });
  const cells = splitCells(groupLines([glyph("Kabel", 10, 25), glyph("CYKY", 37, 22), glyph("1 850,00", 200, 40)])[0]);
  assert.deepEqual(cells.map((c) => c.text), ["Kabel CYKY", "1 850,00"]);
});

test("unreadable documents fail with a reason instead of an empty result", async () => {
  await assert.rejects(parseDocument(fixture("sken-nabidka.pdf"), "pdf"), { code: "ocr_required" });
  await assert.rejects(parseDocument(fixture("poskozeny.pdf"), "pdf"), { code: "invalid_file" });
  await assert.rejects(parseDocument(new TextEncoder().encode("%PDF-1.4 garbage"), "pdf"), { code: "malformed" });
});

test("XLSX: typed values, formula and hidden-sheet handling", async () => {
  const xlsx = await parseDocument(fixture("kabelshop-cenik.xlsx"), "xlsx");
  const row = xlsx.rows.find((r) => r.cells.some((c) => c.text === "KS-1025"))!;
  const price = row.cells.find((c) => c.locator.kind === "xlsx" && c.locator.cell === "G6")!;
  assert.equal(price.number, "17.9");
  assert.ok(row.cells.find((c) => c.locator.kind === "xlsx" && c.locator.cell === "H6")?.formula);
  assert.deepEqual(xlsx.stats.sheets, ["Ceník", "Podmínky"]);
  assert.ok(xlsx.warnings.some((w) => w.includes("interní")));
  assert.ok(!xlsx.rows.some((r) => r.cells.some((c) => c.text.includes("neposílat"))));
});

test("signatures: claimed format must match the bytes; zip bombs are refused", () => {
  assert.equal(checkSignature(fixture("elektro-novak-nabidka.pdf"), "pdf"), null);
  assert.ok(checkSignature(fixture("elektro-novak-nabidka.pdf"), "xlsx"));
  assert.ok(checkSignature(fixture("kabelshop-cenik.xlsx"), "csv"));
  assert.equal(checkSignature(fixture("kabelshop-cenik.xlsx"), "xlsx"), null);
  const zip = fixture("kabelshop-cenik.xlsx").slice();
  const entries = readZipDirectory(zip);
  assert.ok(Array.isArray(entries) && entries.some((e) => e.name === "xl/workbook.xml"));
  // Claim a 4 GB entry in the central directory.
  const view = new DataView(zip.buffer);
  const cd = zip.findLastIndex((_, i) => i < zip.length - 4 && view.getUint32(i, true) === 0x02014b50);
  view.setUint32(cd + 24, 0xfffffffe, true);
  assert.match(String(readZipDirectory(zip)), /příliš velký/);
});

const doc: ParsedDocument = {
  format: "csv",
  parser: "test",
  parserVersion: "0",
  stats: { characters: 0 },
  warnings: [],
  rows: [
    { id: "r1", section: "CSV", cells: ["Popis", "Množství", "MJ", "Cena", "Celkem"].map((text, i) => ({ id: `r1c${i + 1}`, text, locator: { kind: "csv", row: 1, column: String(i + 1) } })) },
    { id: "r2", section: "CSV", cells: ["Kabel CYKY", "500 m", "100 m", "1 850,00 Kč", "9 250,00"].map((text, i) => ({ id: `r2c${i + 1}`, text, locator: { kind: "csv", row: 2, column: String(i + 1) } })) },
    { id: "r3", section: "CSV", cells: ["Jistič", "10", "ks", "89,90", "999,00"].map((text, i) => ({ id: `r3c${i + 1}`, text, locator: { kind: "csv", row: 3, column: String(i + 1) } })) },
    { id: "r4", section: "CSV", cells: ["Vodič", "role", "2 450"].map((text, i) => ({ id: `r4c${i + 1}`, text, locator: { kind: "csv", row: 4, column: String(i + 1) } })) },
  ],
};
const none = { manufacturer: null, mpn: null, supplier_code: null, ean: null, package_size: null, vat: null, moq: null, currency: null, delivery_time: null };
const offer: OfferProposal = { supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: null, payment_terms: null, delivery_terms: null };

test("validation: values come only from cited cells; arithmetic is checked, never trusted", () => {
  const proposals: ItemProposal[] = [
    { row: "r2", description: "r2c1", quantity: "r2c2", unit: "r2c3", unit_price: 'r2c4@x609="1 850,00 Kč"', price_unit: "r2c3", total_price: "r2c5", ...none },
    { row: "r3", description: "r3c1", quantity: "r3c2", unit: "r3c3", unit_price: "r3c4", price_unit: null, total_price: "r3c5", ...none },
    { row: "r4", description: "r4c1", quantity: null, unit: "r4c2", unit_price: "r4c3", price_unit: "r4c2", total_price: "r9c9", ...none },
    { row: "r2", description: "r2c1", quantity: null, unit: null, unit_price: null, price_unit: null, total_price: null, ...none },
    { row: "r77", description: "r2c1", quantity: null, unit: null, unit_price: null, price_unit: null, total_price: null, ...none },
  ];
  const items = normalizeItems(proposals, doc, normalizeOffer(offer, doc));
  assert.equal(items.length, 3, "repeated and unknown rows are dropped");

  const [cable, breaker, roll] = items;
  assert.equal(cable.unitPrice, "1850.00");
  assert.equal(cable.priceBasisQuantity, "100");
  assert.equal(cable.priceBasisUnit, "m");
  assert.equal(cable.pricePerBaseUnit, "18.5");
  assert.equal(cable.evidence.price_per_base_unit.kind, "derived");
  assert.equal(cable.currency, "CZK");
  assert.equal(cable.reviewStatus, "ok", "500 × 1850 / 100 = 9250");

  assert.equal(breaker.evidence.price_unit.kind, "inferred");
  assert.ok(breaker.issues.some((i) => i.code === "price_inconsistent"), "10 × 89.90 ≠ 999.00");
  assert.equal(breaker.reviewStatus, "needs_review");

  assert.equal(roll.unit, null, "'role' is not guessed");
  assert.equal(roll.priceBasisUnit, null);
  assert.equal(roll.pricePerBaseUnit, null);
  assert.equal(roll.totalPrice, null);
  assert.deepEqual(roll.issues.map((i) => i.code).sort(), ["source_not_found", "unknown_unit", "unknown_unit"]);
});

test("offer: missing stays missing, currency falls back only to unanimous lines", () => {
  const empty = normalizeOffer(offer, doc, []);
  assert.equal(empty.currency, null);
  assert.deepEqual(empty.issues.map((i) => i.code).sort(), ["missing_currency", "no_items"]);
  const cited = normalizeOffer({ ...offer, valid_until: "r1c1", offer_date: null }, doc, []);
  assert.equal(cited.validUntil, null);
});

test("chunks bound prompt size and carry headers as context", () => {
  const big: ParsedDocument = { ...doc, rows: Array.from({ length: 100 }, (_, i) => ({ ...doc.rows[i % 3], id: `r${i + 1}` })) };
  const chunks = itemChunks(big, 35);
  assert.equal(chunks.length, 3);
  assert.ok(chunks[1].prompt.includes("CONTEXT ROWS"));
  assert.ok(chunks.every((chunk) => chunk.rows.length <= 35));
});

test("negative typed spreadsheet values are rejected before persistence", () => {
  const typed = structuredClone(doc);
  typed.rows[2].cells[3].number = "-89.9";
  const [item] = normalizeItems([
    { ...none, row: "r3", description: "r3c1", quantity: "r3c2", unit: "r3c3", unit_price: "r3c4", price_unit: null, total_price: null },
  ], typed, normalizeOffer(offer, typed));
  assert.equal(item.unitPrice, null);
  assert.equal(item.reviewStatus, "needs_review");
  assert.ok(item.issues.some((issue) => issue.code === "negative_value"));
});

test("extraction schema distinguishes row ids from field citations", async () => {
  const { ItemProposal } = await import("./extract/schema.ts");
  const proposal = { ...none, row: "r2", description: "r2c1", quantity: null, unit: null, unit_price: null, price_unit: null, total_price: null };
  assert.equal(ItemProposal.safeParse(proposal).success, true);
  assert.equal(ItemProposal.safeParse({ ...proposal, row: "r2c1" }).success, false);
  assert.equal(ItemProposal.safeParse({ ...proposal, row: "" }).success, false);
});

test("malformed CSV reports unmatched quotes", async () => {
  await assert.rejects(parseDocument(new TextEncoder().encode('Popis;Cena\n"unfinished;10'), "csv"), { code: "malformed" });
});
