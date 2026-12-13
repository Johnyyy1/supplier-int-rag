import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { caseInput, type Case } from "../../lib/procurement/dataset.ts";
import { compareOffers } from "../../lib/procurement/engine.ts";
import { trim } from "../pipeline/numbers.ts";
import { comparisonWorkbook, money, neutralize } from "./export.ts";

const dataset = JSON.parse(readFileSync(new URL("../../../eval/procurement/scenarios.json", import.meta.url), "utf8")) as { cases: Case[] };
const meta = { comparisonId: "c", inputHash: "h", createdAt: new Date("2026-12-13T10:00:00Z"), createdBy: "test" };
const SHEETS = ["Souhrn", "Požadavek", "Produkty", "Dodavatelé", "Alokace", "Chybějící údaje", "Zdroje", "Předpoklady"];

async function read(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb;
}
const decimalOf = (v: ExcelJS.CellValue) => (typeof v === "number" ? String(v) : String(v));

test("every exported amount reads back to exactly the stored decimal, for every dataset case", async () => {
  for (const c of dataset.cases) {
    const input = caseInput(c);
    const result = compareOffers(input);
    const wb = await read(await comparisonWorkbook(input, result, meta));
    assert.deepEqual(wb.worksheets.map((w) => w.name), SHEETS, c.id);
    const alloc = wb.getWorksheet("Alokace")!;
    const rows = alloc.getSheetValues().slice(2) as ExcelJS.CellValue[][];
    let i = 0;
    for (const s of result.scenarios) {
      for (const a of s.allocation) {
        const row = rows[i++];
        assert.equal(decimalOf(row[8]), trim(a.total), `${c.id} ${s.id} ${a.requestLineId} line total`);
        assert.equal(decimalOf(row[6]), trim(a.quantity), `${c.id} quantity`);
      }
      if (s.totals) for (const key of ["goods", "delivery", "fees", "total"] as const) assert.equal(decimalOf(rows[i++][8]), trim(s.totals[key]), `${c.id} ${s.id} ${key}`);
      else i++;
    }
    assert.equal(i, rows.length, `${c.id}: no unexpected allocation rows`);
    const summary = wb.getWorksheet("Souhrn")!;
    const scenarioRows = (summary.getSheetValues() as ExcelJS.CellValue[][]).filter((r) => r && result.scenarios.some((s) => s.label === r[1]));
    for (const s of result.scenarios) {
      const row = scenarioRows.find((r) => r[1] === s.label)!;
      assert.equal(row[7] == null ? null : decimalOf(row[7]), s.totals ? trim(s.totals.total) : null, `${c.id} summary ${s.id}`);
    }
    for (const ws of wb.worksheets) ws.eachRow((row) => row.eachCell((cell) => assert.notEqual(cell.type, ExcelJS.ValueType.Formula, `${c.id} ${ws.name} ${cell.address}`)));
  }
});

test("text that a spreadsheet could execute is neutralized; numbers a double cannot hold stay text", async () => {
  const c = dataset.cases[0];
  const input = caseInput(c);
  input.request.name = "=HYPERLINK(\"http://evil\",\"x\")";
  input.offers[0].supplierName = "@SUM(1+1)*cmd|' /C calc'!A0";
  input.request.lines[0].description = "+420 123";
  const result = compareOffers(input);
  const wb = await read(await comparisonWorkbook(input, result, meta));
  const texts: string[] = [];
  for (const ws of wb.worksheets) ws.eachRow((row) => row.eachCell((cell) => { if (typeof cell.value === "string") texts.push(cell.value); }));
  assert.ok(texts.some((t) => t.startsWith("'=HYPERLINK")));
  assert.ok(!texts.some((t) => /^[=+\-@]/.test(t)), "no cell text starts with a formula trigger");
  assert.equal(neutralize("-5"), "'-5");
  assert.equal(neutralize("Jistič"), "Jistič");
  assert.equal(money("12345678901234567.89"), "12345678901234567.89", "beyond double precision → text, not a rounded number");
  assert.equal(money("10751.01"), 10751.01);
  assert.equal(money("0.10"), 0.1);
});
