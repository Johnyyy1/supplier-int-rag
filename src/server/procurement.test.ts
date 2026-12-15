// PostgreSQL integration tests for procurement requests, offer terms and stored
// comparisons: workspace isolation, validation, idempotency, reproducibility.
// Set TEST_DATABASE_URL to a disposable, migrated database; skipped otherwise.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { sql } from "drizzle-orm";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
if (url) process.env.DATABASE_URL = url;
if (url) await (await import("./db/disposable.ts")).assertDisposable(url);

const { getDb, closeDb, schema } = await import("./db/client.ts");
const records = await import("./records.ts");
const { reviewDocument } = await import("./review.ts");
const q = await import("./matching/jobs.ts");
const svc = await import("./matching/service.ts");
const requests = await import("./procurement/requests.ts");
const comparisons = await import("./procurement/comparisons.ts");
const { recordOfferTerms } = await import("./procurement/offer-terms.ts");
const { compareOffers } = await import("../lib/procurement/engine.ts");
const { runProcurementTool } = await import("./procurement/tools.ts");
const { procurementCatalog } = await import("./procurement/catalog.ts");

const A = "00000000-0000-4000-8000-0000000000a2";
const B = "00000000-0000-4000-8000-0000000000b2";
const db = () => getDb();

before(async () => {
  if (skip) return;
  await db().execute(sql`truncate workspaces, projects, suppliers, documents, document_versions, processing_jobs, extraction_runs, extracted_offers, extracted_line_items, review_events, matching_runs, matching_events, products, supplier_products, match_candidates, match_decisions, product_embeddings, procurement_requests, procurement_request_versions, offer_terms, procurement_comparisons cascade`);
  await db().insert(schema.workspaces).values([{ id: A, name: "A" }, { id: B, name: "B" }]);
});
after(async () => { if (!skip) await closeDb(); });

const BREAKER = { description: "Jistič B16/1 6 kA", manufacturer: "OEZ", mpn: "LTN-16B-1", ean: "4006381333931" };
/** A completed, fully cited document with one breaker line at `price` CZK/ks excl. VAT. */
async function seedOffer(workspaceId: string, projectId: string, supplierName: string, price: string) {
  const supplier = await records.findOrCreateSupplier(workspaceId, supplierName);
  const [doc] = await db().insert(schema.documents).values({ workspaceId, projectId, supplierId: supplier.id, filename: `${supplierName}.csv`, format: "csv" }).returning();
  const [version] = await db().insert(schema.documentVersions).values({ workspaceId, documentId: doc.id, version: 1, storageKey: `k/${doc.id}`, sizeBytes: 1, sha256: doc.id, contentType: "text/csv", status: "completed" }).returning();
  const [job] = await db().insert(schema.processingJobs).values({ workspaceId, documentVersionId: version.id, status: "succeeded" }).returning();
  const [run] = await db().insert(schema.extractionRuns).values({ workspaceId, documentVersionId: version.id, jobId: job.id, status: "completed", parser: "test", parserVersion: "1", startedAt: new Date() }).returning();
  const ev = (value: string, cell: string) => ({ kind: "extracted" as const, original: value, value, cellId: cell, locator: { kind: "csv" as const, row: 1, column: cell } });
  const [offer] = await db().insert(schema.extractedOffers).values({
    workspaceId, runId: run.id, projectId, supplierId: supplier.id, documentVersionId: version.id, currency: "CZK", validUntil: "2099-12-31", pricesIncludeVat: "excl", reviewStatus: "ok",
    evidence: { currency: ev("CZK", "r1c1"), valid_until: ev("2099-12-31", "r1c2"), prices_vat: ev("bez DPH", "r1c3") },
  }).returning();
  const fields = { description: BREAKER.description, manufacturer: BREAKER.manufacturer, mpn: BREAKER.mpn, ean: BREAKER.ean, unit_price: price, price_unit: "1 ks", vat: "21", price_includes_vat: "bez DPH" };
  await db().insert(schema.extractedLineItems).values({
    workspaceId, offerId: offer.id, position: 0, sourceRowId: "r2", ...BREAKER, unit: "ks", unitPrice: price, priceBasisQuantity: "1", priceBasisUnit: "ks", currency: "CZK", vatRate: "21", priceIncludesVat: "excl", reviewStatus: "ok",
    evidence: Object.fromEntries(Object.entries(fields).map(([k, v], i) => [k, ev(v, `r2c${i}`)])),
  });
  await db().update(schema.documentVersions).set({ currentRunId: run.id }).where(sql`id = ${version.id}`);
  // A person approves header and line, as in the review UI.
  for (const target of ["offer", "r2"]) {
    const detail = (await records.getDocumentDetail(workspaceId, doc.id))!;
    await reviewDocument(workspaceId, "reviewer", doc.id, { runId: run.id, revision: detail.reviewRevision, target, action: "approve_record" });
  }
  return { docId: doc.id, versionId: version.id, supplierId: supplier.id };
}
async function match(workspaceId: string, projectId: string) {
  await db().execute(sql`update matching_runs set status = 'failed' where status in ('queued', 'running')`);
  await q.enqueueMatching(db(), workspaceId, projectId);
  const run = await q.claimMatchingRun("test-worker");
  await svc.runMatchingJob(run!, svc.matchingConfig(null));
}
const line = (productId: string, quantity = "10") => ({ id: "l1", productId, description: "Jistič", quantity, unit: "ks" as const, requiredBy: null, specifications: [], currentSupplierId: null });
const payload = (lines: ReturnType<typeof line>[], extra: Record<string, unknown> = {}) => ({
  currency: "CZK", priceBasis: "net", lines, preferredSupplierIds: [], excludedSupplierIds: [], maxSuppliers: null, exchangeRates: [], baselineSupplierId: null, historicalCost: null, ...extra,
});

test("a request compares reviewed offers, is idempotent, reproducible and never silently changes", { skip }, async () => {
  const projectId = (await records.createProject(A, { name: "Rozvaděč", baseCurrency: "CZK" })).id;
  const elmat = await seedOffer(A, projectId, "ELMAT", "100");
  const oez = await seedOffer(A, projectId, "OEZ Direct", "90");
  await match(A, projectId);
  const members = await db().select().from(schema.supplierProducts).where(sql`workspace_id = ${A}`);
  assert.equal(members.length, 2);
  assert.equal(members[0].productId, members[1].productId, "identical GTIN+MPN link to one canonical product");
  const productId = members[0].productId!;

  const { id } = await requests.createRequest(A, "buyer", { projectId, name: "Jističe Q1" });
  await requests.updateRequest(A, "buyer", id, { expectedVersion: 1, name: "Jističe Q1", description: "", payload: payload([line(productId)]), status: "ready" });
  await assert.rejects(requests.updateRequest(A, "buyer", id, { expectedVersion: 1, name: "x", description: "", payload: payload([line(productId)]) }), { status: 409 }, "stale version");

  // Delivery terms are unknown for everyone: no verified total exists, only a lower bound.
  const first = await comparisons.runComparison(A, "buyer", id, { expectedVersion: 2 });
  const again = await comparisons.runComparison(A, "buyer", id, { expectedVersion: 2 });
  assert.deepEqual(again, { id: first.id, reused: true }, "same input → same stored comparison");
  let stored = (await comparisons.getComparison(A, first.id))!;
  const lowest = stored.comparison.result.scenarios.find((s) => s.id === "lowest")!;
  assert.equal(lowest.status, "insufficient_information");
  assert.equal(lowest.totals, null, "no total is invented for unknown delivery");
  assert.equal(lowest.optimistic?.total, "900.00");
  assert.equal(lowest.optimistic?.allocation[0].supplierId, oez.supplierId);
  assert.deepEqual(compareOffers(stored.comparison.input), stored.comparison.result, "stored input recomputes to the stored result");
  assert.equal(comparisons.inputHash(stored.comparison.input), stored.comparison.inputHash, "hash survives the jsonb round trip");
  assert.deepEqual(stored.freshness, { requestChanged: false, dataChanged: false, dateChanged: false });

  // Reviewer states both suppliers deliver free: a new input, a new verified comparison; the old one is untouched.
  for (const offer of [elmat, oez])
    await recordOfferTerms(A, "reviewer", projectId, { documentVersionId: offer.versionId, expectedTermsId: null, note: "Obchodní podmínky, str. 2",
      terms: { deliveryFee: { state: "none" }, freeDeliveryFrom: { state: "none" }, orderFee: { state: "none" }, minimumOrderValue: { state: "none" }, lines: {} } });
  await assert.rejects(recordOfferTerms(A, "reviewer", projectId, { documentVersionId: oez.versionId, expectedTermsId: null, note: "x", terms: { deliveryFee: { state: "unknown" }, freeDeliveryFrom: { state: "unknown" }, orderFee: { state: "unknown" }, minimumOrderValue: { state: "unknown" }, lines: {} } }), { status: 409 });
  stored = (await comparisons.getComparison(A, first.id))!;
  assert.equal(stored.freshness.dataChanged, true, "the old comparison is flagged, not rewritten");
  assert.equal(stored.comparison.result.scenarios.find((s) => s.id === "lowest")!.status, "insufficient_information");
  const second = await comparisons.runComparison(A, "buyer", id, { expectedVersion: 2 });
  assert.notEqual(second.id, first.id);
  const verified = (await comparisons.getComparison(A, second.id))!.comparison.result.scenarios.find((s) => s.id === "lowest")!;
  assert.equal(verified.status, "optimal");
  assert.equal(verified.verification, "verified");
  assert.equal(verified.allocation[0].supplierId, oez.supplierId);
  assert.equal(verified.totals?.total, "900.00");

  // Duplicate keeps the payload under a new id; archive blocks edits and runs.
  const copy = await requests.duplicateRequest(A, "buyer", id);
  assert.equal((await requests.getRequest(A, copy.id))!.current.payload.lines[0].productId, productId);
  await requests.setArchived(A, copy.id, true);
  await assert.rejects(comparisons.runComparison(A, "buyer", copy.id, { expectedVersion: 1 }), { status: 409 });
  assert.equal((await comparisons.listComparisons(A, id)).length, 2);

  // Builder catalog: the canonical product, verifiably offered by both suppliers.
  const catalog = (await procurementCatalog(A, projectId))!;
  assert.deepEqual(catalog.products.map((p) => [p.id, p.suppliers, p.unconfirmedSuppliers]), [[productId, 2, 0]]);
  assert.equal(catalog.offers.filter((o) => o.terms).length, 2);

  // Copilot tools read stored results or run the engine; they never take a workspace argument.
  const tool = (name: string, args: unknown, ws = A) => runProcurementTool(ws, name, args);
  const custom = await tool("calculateScenarios", { comparisonId: second.id, scenarios: [{ id: "no-oez", label: "Bez OEZ", maxSuppliers: null, onlySupplierIds: null, excludeSupplierIds: [oez.supplierId] }] }) as { totals: { total: string } }[];
  assert.equal(custom[0].totals.total, "1000.00", "engine, not the caller, computes the alternative");
  assert.equal((await tool("getSourceEvidence", { comparisonId: second.id, requestLineId: "l1" }) as unknown[]).length, 2);
  await assert.rejects(tool("getEligibleOffers", { comparisonId: second.id }, B), { status: 404 });
  await assert.rejects(tool("getProcurementRequest", { requestId: id }, B), { status: 404 });
  await assert.rejects(tool("getProcurementRequest", { requestId: id, workspaceId: A }), { status: 400 }, "extra arguments are refused");
  await assert.rejects(tool("constructor", {}), { status: 400 });

  const { runCopilotTool } = await import("./retrieval/registry.ts");
  const { understandQuery } = await import("./retrieval/query.ts");
  const session = { workspaceId: A, userId: "buyer" };
  const plan = understandQuery("Which supplier is cheapest for 500 units?");
  const calculated = await runCopilotTool(session, plan.steps[0], {
    comparisonId: second.id, quantityOverrides: [{ requestLineId: "l1", quantity: "500" }],
    scenarios: [{ id: "updated", label: "500 units", maxSuppliers: null, onlySupplierIds: null, excludeSupplierIds: [] }],
  });
  assert.equal(calculated.ok, true);
  assert.equal((calculated as { data: { allocation: { quantity: string }[] }[] }).data[0].allocation[0].quantity, "500");
  const statement = await runCopilotTool(session, "verifyCitation", {
    projectId, citation: { source: { kind: "comparison", id: second.id, requestLineId: "l1" } },
  });
  assert.equal(statement.ok, true);
  assert.equal((statement as { data: { valid: boolean } }).data.valid, true);
  assert.equal((await runCopilotTool(session, "listComparisonHistory", { requestId: id })).ok, true);
  const code = catalog.products[0].mpn!;
  const lookup = (workspaceId: string) => runCopilotTool({ ...session, workspaceId }, "lookupProduct", { projectId, identifier: code });
  const result = await lookup(A);
  assert.equal(result.ok, true);
  assert.equal((result as { data: unknown[] }).data.length, 2);
  assert.deepEqual((await lookup(B) as { data: unknown }).data, []);
  const oezDocument = catalog.offers.find((offer) => offer.supplierId === oez.supplierId)!;
  await records.deleteDocument(A, oezDocument.documentId);
  assert.equal((await lookup(A) as { data: unknown[] }).data.length, 1, "stale catalog provenance is excluded");

  // --- workspace isolation: B sees nothing of A and cannot reference A's data ---
  assert.equal(await procurementCatalog(B, projectId), null);
  assert.equal(await requests.getRequest(B, id), null);
  assert.equal(await comparisons.getComparison(B, first.id), null);
  assert.deepEqual(await comparisons.listComparisons(B, id), []);
  await assert.rejects(requests.updateRequest(B, "x", id, { expectedVersion: 2, name: "x", description: "", payload: payload([]) }), { status: 404 });
  await assert.rejects(comparisons.runComparison(B, "x", id, { expectedVersion: 2 }), { status: 404 });
  await assert.rejects(requests.duplicateRequest(B, "x", id), { status: 404 });
  await assert.rejects(requests.setArchived(B, id, true), { status: 404 });
  await assert.rejects(requests.createRequest(B, "x", { projectId, name: "x" }), { status: 404 });
  await assert.rejects(recordOfferTerms(B, "x", projectId, { documentVersionId: oez.versionId, expectedTermsId: null, note: "x", terms: { deliveryFee: { state: "none" }, freeDeliveryFrom: { state: "none" }, orderFee: { state: "none" }, minimumOrderValue: { state: "none" }, lines: {} } }), { status: 404 });
  const projectB = (await records.createProject(B, { name: "B", baseCurrency: "CZK" })).id;
  const own = await requests.createRequest(B, "x", { projectId: projectB, name: "B" });
  await assert.rejects(requests.updateRequest(B, "x", own.id, { expectedVersion: 1, name: "B", description: "", payload: payload([line(productId)]) }), { status: 400 }, "A's product is not referenceable from B");
  await assert.rejects(requests.updateRequest(B, "x", own.id, { expectedVersion: 1, name: "B", description: "", payload: payload([], { preferredSupplierIds: [oez.supplierId] }) }), { status: 400 }, "nor A's supplier");
});

test("malformed and hostile request payloads are rejected at the boundary", { skip }, async () => {
  const projectId = (await records.createProject(A, { name: "Validace", baseCurrency: "CZK" })).id;
  const { id } = await requests.createRequest(A, "buyer", { projectId, name: "V" });
  const product = (await db().select().from(schema.products).where(sql`workspace_id = ${A}`))[0]?.id ?? "00000000-0000-4000-8000-000000000999";
  const bad: [string, unknown][] = [
    ["negative quantity", payload([line(product, "-1")])],
    ["zero quantity", payload([line(product, "0")])],
    ["fractional pieces", payload([line(product, "1.5")])],
    ["float notation", payload([line(product, "1e3")])],
    ["too many lines", payload(Array.from({ length: 201 }, (_, i) => ({ ...line(product), id: `l${i}` })))],
    ["duplicate product", payload([line(product), { ...line(product), id: "l2" }])],
    ["unknown property", { ...payload([line(product)]), __proto__x: 1 }],
    ["sql in id", payload([{ ...line(product), productId: "1; drop table products" }])],
    ["unknown unit", payload([{ ...line(product), unit: "t" as never }])],
    ["impossible date", payload([{ ...line(product), requiredBy: "2026-02-30" as never }])],
    ["rate to itself", payload([line(product)], { exchangeRates: [{ from: "EUR", to: "EUR", rate: "1", source: "x", asOf: "2026-12-12" }] })],
    ["max suppliers 0", payload([line(product)], { maxSuppliers: 0 })],
    ["nonexistent product", payload([line("00000000-0000-4000-8000-000000000999")])],
  ];
  for (const [label, p] of bad)
    await assert.rejects(requests.updateRequest(A, "buyer", id, { expectedVersion: 1, name: "V", description: "", payload: p }), { status: 400 }, label);
  await assert.rejects(requests.updateRequest(A, "buyer", id, { expectedVersion: 1, name: "V", description: "", payload: payload([]), status: "ready" }), { status: 400 }, "ready needs lines");
  assert.equal(await requests.getRequest(A, "not-a-uuid"), null);
  await assert.rejects(comparisons.runComparison(A, "buyer", id, { expectedVersion: "1" }), { status: 400 });
  await assert.rejects(comparisons.runComparison(A, "buyer", id, { expectedVersion: 1 }), { status: 400 }, "no lines");
  // Text that looks like a spreadsheet formula is stored verbatim (neutralized only on export).
  await requests.updateRequest(A, "buyer", id, { expectedVersion: 1, name: "=HYPERLINK(\"http://x\")", description: "@SUM(A1)", payload: payload([]) });
  assert.equal((await requests.getRequest(A, id))!.current.name, "=HYPERLINK(\"http://x\")");
});
