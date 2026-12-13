import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { tableItems } from "./extract/table.ts";
import { compare, trim } from "./numbers.ts";
import { parseDocument } from "./parse/index.ts";
import type { DocumentFormat } from "./types.ts";
import { normalizeItems, normalizeOffer } from "./validate.ts";

// The hand-written ground truth used by `npm run eval`, scored here without any model.
const expected = JSON.parse(readFileSync("eval/expected.json", "utf8")) as {
  fixtures: {
    file: string;
    format: DocumentFormat;
    outcome: string;
    items?: { key: string; unitPrice: string | null; basis: string | null; quantity: string | null; totalPrice: string | null; packageSize?: string; ean?: string; flags?: string[]; source: { page?: number; sheet?: string; row?: number } }[];
  }[];
};
const noOffer = { supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: null, payment_terms: null, delivery_terms: null };
const same = (a: string | null, b: string | null) => (a === null || b === null ? a === b : compare(a, b) === 0);

for (const fixture of expected.fixtures.filter((f) => f.outcome === "parsed"))
  test(`deterministic table mapping matches ground truth: ${fixture.file}`, async () => {
    const parsed = await parseDocument(readFileSync(`eval/fixtures/${fixture.file}`), fixture.format);
    const table = tableItems(parsed);
    assert.ok(table, "a recognized table");
    const items = normalizeItems(table.proposals, parsed, normalizeOffer(noOffer, parsed));
    assert.equal(items.length, fixture.items!.length, "no missed or extra rows");
    for (const want of fixture.items!) {
      const row = parsed.rows.find((r) => r.cells.some((c) => c.text === want.key))!;
      const item = items.find((i) => i.sourceRowId === row.id);
      assert.ok(item, `${want.key} extracted`);
      const basis = item.priceBasisUnit && item.priceBasisQuantity ? `${trim(item.priceBasisQuantity)} ${item.priceBasisUnit}` : null;
      assert.ok(same(item.unitPrice, want.unitPrice), `${want.key} price ${item.unitPrice}`);
      assert.equal(basis, want.basis, `${want.key} basis`);
      assert.ok(same(item.quantity, want.quantity), `${want.key} quantity ${item.quantity}`);
      assert.ok(same(item.totalPrice, want.totalPrice), `${want.key} total ${item.totalPrice}`);
      if (want.packageSize) assert.ok(same(item.packageSize, want.packageSize), `${want.key} package`);
      if (want.ean) assert.equal(item.ean, want.ean);
      if (want.flags) {
        assert.ok(item.issues.some((i) => want.flags!.includes(i.code)), `${want.key} flagged`);
        assert.equal(item.reviewStatus, "needs_review");
      }
      const locator = item.evidence.unit_price?.locator ?? item.evidence.description.locator!;
      if (locator.kind === "pdf") assert.equal(locator.page, want.source.page);
      else if (locator.kind === "xlsx") assert.equal(Number(locator.cell.replace(/^[A-Z]+/, "")), want.source.row);
      else assert.equal(locator.row, want.source.row);
    }
  });

test("unknown column, stray value or rows after the table fall back to the model", async () => {
  const csv = await parseDocument(readFileSync("eval/fixtures/elmat-katalog.csv"), "csv");
  const renamed = structuredClone(csv);
  renamed.rows[0].cells[4].text = "Záhadný sloupec";
  assert.equal(tableItems(renamed), null);

  const stray = structuredClone(csv);
  stray.rows[2].cells.push({ id: "r3c12", text: "?", locator: { kind: "csv", row: 3, column: "L" } });
  assert.equal(tableItems(stray), null);

  const pdf = await parseDocument(readFileSync("eval/fixtures/elektro-novak-nabidka.pdf"), "pdf");
  const shifted = structuredClone(pdf);
  shifted.rows.find((r) => r.id === "r9")!.cells[7].x! += 20; // price no longer under its header
  assert.equal(tableItems(shifted), null);

  const trailing = structuredClone(pdf);
  trailing.rows.push({ ...structuredClone(trailing.rows.find((r) => r.id === "r15")!), id: "r99" });
  assert.equal(tableItems(trailing), null, "an item-like row after the closing notes");
});

test("a section with an unexplained table never maps", async () => {
  const xlsx = await parseDocument(readFileSync("eval/fixtures/kabelshop-cenik.xlsx"), "xlsx");
  const extra = structuredClone(xlsx);
  extra.rows.push({ id: "r50", section: "List Akce", cells: ["A", "B", "C"].map((text, i) => ({ id: `r50c${i + 1}`, text, locator: { kind: "xlsx" as const, sheet: "Akce", cell: `${text}1` } })) });
  assert.equal(tableItems(extra), null);
});
