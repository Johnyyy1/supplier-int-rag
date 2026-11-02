import assert from "node:assert/strict";
import { test } from "node:test";
import { lightingProject } from "../demo/fixtures/project-lighting.ts";
import { materialProject } from "../demo/fixtures/project-material.ts";
import { switchgearProject } from "../demo/fixtures/project-switchgear.ts";
import { suppliers } from "../demo/fixtures/suppliers.ts";
import { buildComparison, evaluateOffer } from "./comparison.ts";
import { comparisonToCsv } from "./export.ts";
import { buildInsights } from "./insights.ts";
import type { Review } from "./types";

const comparison = buildComparison(materialProject);
const row = (productId: string, target = comparison) => {
  const found = target.rows.find((candidate) => candidate.product.id === productId);
  assert.ok(found, productId);
  return found;
};
const offerFrom = (productId: string, supplierId: string, target = comparison) => {
  const found = row(productId, target).offers.find((offer) => offer.supplier.id === supplierId);
  assert.ok(found, `${productId}/${supplierId}`);
  return found;
};
const confirmed: Review = { outcome: "confirmed", reviewedBy: "test", reviewedAt: "2026-11-02" };

test("dataset matches the milestone brief", () => {
  const all = [materialProject, switchgearProject, lightingProject];
  assert.equal(Object.keys(suppliers).length, 5);
  assert.equal(all.length, 3);
  const lines = all.reduce((sum, item) => sum + item.requirements.length, 0);
  assert.ok(lines >= 25 && lines <= 40, `${lines} product lines`);
  for (const item of all) {
    for (const line of item.offerLines) {
      assert.ok(item.requirements.some((req) => req.id === line.requirementId), line.id);
      assert.ok(item.offers.some((offer) => offer.id === line.offerId), line.id);
      assert.ok(line.evidence.length >= 3, `${line.id} needs provenance`);
    }
    assert.equal(new Set(item.offerLines.map((line) => line.id)).size, item.offerLines.length);
  }
});

test("pack sizes normalize to the required unit: 100 m for 2 900 Kč is 29 Kč/m (PRD FR-06)", () => {
  const offer = offerFrom("cyky-3x25", "voltana");
  assert.equal(offer.unitPrice, 29);
  assert.equal(offer.calculation, "2\u00a0900,00 Kč ÷ 100\u00a0m = 29,00 Kč/m");
  assert.equal(row("cyky-3x25").best?.supplier.id, "voltana");
});

test("VAT-inclusive prices compare on the net value", () => {
  const offer = offerFrom("cyky-3x15", "instaro");
  assert.equal(offer.unitPrice, 17.77);
  assert.match(offer.calculation ?? "", /÷ 1,21/);
});

test("expired offers keep their price but never win", () => {
  const offer = offerFrom("cyky-3x15", "instaro");
  assert.equal(offer.state, "expired");
  assert.equal(row("cyky-3x15").best?.supplier.id, "voltana");
});

test("MOQ raises the quantity actually bought, so a lower unit price can cost more", () => {
  const offer = offerFrom("cyky-5x25", "kabelmont");
  assert.equal(offer.moqRaisesQuantity, true);
  assert.equal(offer.orderQuantity, 500);
  assert.equal(offer.lineTotal, 23050);
  assert.equal(row("cyky-5x25").best?.supplier.id, "kabelmont");
  assert.ok((offerFrom("cyky-5x25", "voltana").lineTotal as number) < (offer.lineTotal as number));
});

test("orders round up to whole packs", () => {
  assert.equal(offerFrom("krabice-ku68", "voltana").orderQuantity, 500);
  assert.equal(offerFrom("jistic-c32", "voltana").orderQuantity, 30);
  assert.equal(offerFrom("trubka-20", "severka").orderQuantity, 300);
});

test("a missing price stays null and is not treated as zero", () => {
  const offer = offerFrom("jistic-b16", "kabelmont");
  assert.equal(offer.state, "missing_price");
  assert.equal(offer.unitPrice, null);
  assert.equal(offer.lineTotal, null);
  assert.notEqual(row("jistic-b16").best?.supplier.id, "kabelmont");
});

test("an undocumented unit conversion blocks the comparison", () => {
  const offer = offerFrom("cya-6", "voltana");
  assert.equal(offer.state, "incompatible_unit");
  assert.equal(offer.unitPrice, null);
});

test("probable matches stay out of the best price until a human confirms them", () => {
  assert.equal(offerFrom("jistic-b16", "voltana").state, "pending_match");
  assert.equal(row("jistic-b16").best?.supplier.id, "severka");
  assert.equal(row("jistic-b16").cheaperPending?.supplier.id, "voltana");
  assert.equal(row("jistic-b16").status, "needs_review");

  const line = materialProject.offerLines.find((item) => item.id === "o-voltana-1-jistic-b16");
  assert.ok(line);
  const after = buildComparison(materialProject, { [line.id]: confirmed });
  assert.equal(row("jistic-b16", after).best?.supplier.id, "voltana");
  assert.equal(row("jistic-b16", after).best?.unitPrice, 78.9);
  assert.equal(after.counts.pendingMatches, comparison.counts.pendingMatches - 1);
});

test("rejecting a match removes it from the candidates", () => {
  const after = buildComparison(materialProject, {
    "o-voltana-1-jistic-b16": { ...confirmed, outcome: "rejected" },
  });
  assert.equal(offerFrom("jistic-b16", "voltana", after).state, "rejected");
  assert.equal(row("jistic-b16", after).cheaperPending, null);
});

test("an alternative is never counted as identical", () => {
  assert.equal(offerFrom("jistic-c32", "kabelmont").state, "alternative");
  assert.equal(row("rozvodnice-24").status, "unmatched");
  assert.equal(row("rozvodnice-24").best, null);
});

test("a mismatched currency blocks calculation instead of mixing currencies", () => {
  const line = materialProject.offerLines[0];
  const offer = materialProject.offers.find((item) => item.id === line.offerId);
  assert.ok(offer);
  const evaluated = evaluateOffer(
    line,
    { ...offer, currency: "EUR" },
    suppliers.severka,
    materialProject.requirements[0],
    null,
    "CZK",
    "2026-11-02",
  );
  assert.equal(evaluated.state, "foreign_currency");
  assert.equal(evaluated.unitPrice, null);
});

test("unknown shipping keeps a supplier total incomplete", () => {
  const voltana = comparison.suppliers.find((item) => item.supplier.id === "voltana");
  assert.equal(voltana?.shipping?.status, "unknown");
  assert.equal(voltana?.isComplete, false);
});

test("the supplier filter recalculates the best price among the chosen suppliers", () => {
  const onlySeverka = buildComparison(materialProject, {}, ["severka"]);
  assert.equal(row("cyky-3x25", onlySeverka).best?.supplier.id, "severka");
  assert.equal(row("cyky-3x25", onlySeverka).spreadPercent, null);
});

test("spread compares the highest and lowest comparable price", () => {
  // Voltana 29,00 vs Kabelmont 30,20 (Instaro is expired and does not count).
  assert.equal(row("cyky-3x25").spreadPercent, 4.14);
  assert.equal(row("cyky-3x25").spreadTotal, 960);
});

test("insights cite the rows they rest on and follow review state", () => {
  const insights = buildInsights(comparison);
  assert.ok(insights.length >= 3);
  for (const insight of insights) assert.ok(insight.requirementIds.length > 0, insight.id);
  const pending = materialProject.offerLines.filter((line) => line.match.status === "probable_match");
  const decisions = Object.fromEntries(pending.map((line) => [line.id, confirmed]));
  const after = buildInsights(buildComparison(materialProject, decisions));
  assert.equal(after.find((insight) => insight.id === "pending-matches"), undefined);
});

test("a completed project has nothing left to review", () => {
  assert.equal(buildComparison(lightingProject).counts.rowsToReview, 0);
});

test("CSV export uses Czech Excel conventions, keeps unknowns empty and blocks formulas", () => {
  const csv = comparisonToCsv(comparison.rows, materialProject.suppliers, "2026-11-02");
  assert.ok(csv.startsWith("﻿Produkt;"));
  const b16 = csv.split("\r\n").find((line) => line.startsWith("Jistič B16/1"));
  assert.ok(b16);
  assert.match(b16, /;;cena neuvedena;/);
  assert.match(b16, /84,50;ověřeno/);

  const unsafe = comparison.rows[0];
  const hostile = comparisonToCsv(
    [{ ...unsafe, product: { ...unsafe.product, canonicalName: '=HYPERLINK("x")' } }],
    materialProject.suppliers,
    "2026-11-02",
  );
  assert.match(hostile, /"'=HYPERLINK\(""x""\)"/);
});

test("the custom table text size survives class merging next to a text color", async () => {
  const { cn } = await import("../utils.ts");
  assert.equal(cn("text-table", "text-success"), "text-table text-success");
  assert.equal(cn("text-table", "text-sm"), "text-sm");
});
