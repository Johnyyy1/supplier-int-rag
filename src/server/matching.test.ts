// PostgreSQL integration tests for review carry-forward, the matching queue
// and product identity. Set TEST_DATABASE_URL to a disposable database
// migrated with `npm run db:migrate` (it needs pgvector); skipped otherwise.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { sql } from "drizzle-orm";
import type { ModelClient } from "./ai/client.ts";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
if (url) process.env.DATABASE_URL = url;
if (url) await (await import("./db/disposable.ts")).assertDisposable(url);

const { getDb, closeDb, schema } = await import("./db/client.ts");
const records = await import("./records.ts");
const docJobs = await import("./jobs.ts");
const { runJob } = await import("./worker.ts");
const { localStorage } = await import("./storage.ts");
const { reviewDocument } = await import("./review.ts");
const q = await import("./matching/jobs.ts");
const svc = await import("./matching/service.ts");
const { indexEmbeddings, retrieve, semanticChannel } = await import("./retrieval/products.ts");
const { createEmbedder, mockEmbeddings } = await import("./ai/embeddings.ts");
const { ProviderError } = await import("./ai/core.ts");

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";
let dir: string;
let storage: ReturnType<typeof localStorage>;
const db = () => getDb();
const { supplierProducts: sp } = schema;

before(async () => {
  if (skip) return;
  dir = await mkdtemp(path.join(tmpdir(), "si-match-"));
  storage = localStorage(dir);
  await reset();
});
/** Empty database: catalog assertions must not see identical products left behind by earlier tests. */
async function reset() {
  await db().execute(sql`truncate workspaces, projects, suppliers, documents, document_versions, processing_jobs, extraction_runs, extracted_offers, extracted_line_items, review_events, matching_runs, matching_events, products, supplier_products, match_candidates, match_decisions, product_embeddings cascade`);
  await db().insert(schema.workspaces).values([{ id: A, name: "A" }, { id: B, name: "B" }]);
}
after(async () => {
  if (skip) return;
  await closeDb();
  await rm(dir, { recursive: true, force: true });
});

const park = () => db().execute(sql`update matching_runs set status = 'failed' where status in ('queued', 'running')`);
const parkJobs = () => db().execute(sql`update processing_jobs set status = 'failed' where status in ('queued', 'running')`);

interface Row { description: string; manufacturer?: string; mpn?: string; ean?: string; price?: string }
/** A document whose current run has the given line items, each field cited from its own cell. */
async function seedDoc(workspaceId: string, projectId: string, supplierName: string, rows: Row[], status: "completed" | "extracting" = "completed") {
  const supplier = await records.findOrCreateSupplier(workspaceId, supplierName);
  const [doc] = await db().insert(schema.documents).values({ workspaceId, projectId, supplierId: supplier.id, filename: `${supplierName}.csv`, format: "csv" }).returning();
  const [version] = await db().insert(schema.documentVersions).values({ workspaceId, documentId: doc.id, version: 1, storageKey: `k/${doc.id}`, sizeBytes: 1, sha256: doc.id, contentType: "text/csv", status }).returning();
  const runId = await addRun(workspaceId, projectId, supplier.id, version.id, rows);
  return { docId: doc.id, versionId: version.id, supplierId: supplier.id, runId };
}
async function addRun(workspaceId: string, projectId: string, supplierId: string, versionId: string, rows: Row[]) {
  const [job] = await db().insert(schema.processingJobs).values({ workspaceId, documentVersionId: versionId, status: "succeeded" }).returning();
  const [run] = await db().insert(schema.extractionRuns).values({ workspaceId, documentVersionId: versionId, jobId: job.id, status: "completed", parser: "test", parserVersion: "1", startedAt: new Date() }).returning();
  const ev = (value: string, cell: string) => ({ kind: "extracted" as const, original: value, value, cellId: cell, locator: { kind: "csv" as const, row: 1, column: 1 } as never });
  const [offer] = await db().insert(schema.extractedOffers).values({ workspaceId, runId: run.id, projectId, supplierId, documentVersionId: versionId, currency: "CZK", reviewStatus: "ok", evidence: { currency: ev("CZK", "r1c1") } }).returning();
  if (rows.length) await db().insert(schema.extractedLineItems).values(rows.map((r, i) => ({
    workspaceId, offerId: offer.id, position: i, sourceRowId: `r${i + 2}`, description: r.description, manufacturer: r.manufacturer ?? null, mpn: r.mpn ?? null, ean: r.ean ?? null,
    unitPrice: r.price ?? "10", priceBasisQuantity: "1", priceBasisUnit: "ks", currency: "CZK", reviewStatus: "ok" as const,
    evidence: Object.fromEntries([["description", r.description], ["manufacturer", r.manufacturer], ["mpn", r.mpn], ["ean", r.ean], ["unit_price", r.price ?? "10"]].filter(([, v]) => v).map(([k, v], j) => [k!, ev(v!, `r${i + 2}c${j}`)])),
  })));
  await db().update(schema.documentVersions).set({ currentRunId: run.id }).where(sql`id = ${versionId}`);
  return run.id;
}
const project = async (workspaceId: string, name: string) => (await records.createProject(workspaceId, { name, baseCurrency: "CZK" })).id;
/** Claims and runs whatever run is first in the queue. */
async function work(config = svc.matchingConfig(null)) {
  const run = await q.claimMatchingRun("test-worker");
  assert.ok(run, "a run was claimable");
  return { run, outcome: await svc.runMatchingJob(run, config) };
}
const status = async (workspaceId: string, description: string) =>
  (await db().select().from(sp).where(sql`${sp.workspaceId} = ${workspaceId} and ${sp.description} = ${description}`))[0];

const OEZ = { manufacturer: "OEZ", mpn: "LTN-16B-1", ean: "4006381333931" };

// --- defect 4 + material changes: review decisions across reprocessing ------

const csvProvider: ModelClient = {
  name: "test", model: "fixed-citations",
  async generate() {
    return { supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: "r1c6", payment_terms: null, delivery_terms: null } as never;
  },
};

test("inferred price basis and VAT basis are never bulk-approved until a person confirms that assumption", { skip }, async () => {
  await parkJobs();
  const projectId = await project(A, "Assumptions");
  const bytes = new Uint8Array(readFileSync(new URL("../../eval/fixtures/elmat-katalog.csv", import.meta.url)));
  const { id: docId } = await records.createUpload(A, { projectId, supplierName: "ELMAT", filename: "assumptions.csv", bytes }, storage);
  await runJob((await docJobs.claimJob("w"))!, csvProvider, storage);
  let detail = (await records.getDocumentDetail(A, docId))!;
  const review = (body: Record<string, unknown>) => reviewDocument(A, "reviewer", docId, { runId: detail.version.currentRunId, revision: detail.reviewRevision, ...body });
  const { inferredAssumptions } = await import("../lib/review.ts");

  // The CSV has no price-unit column (basis = the line's own unit) and states "bez DPH" only in the header.
  const groups = inferredAssumptions(detail.reviewed);
  const basis = groups.find((g) => g.fields.includes("priceBasisUnit") && g.value.endsWith(" ks"))!;
  const vat = groups.find((g) => g.fields.includes("priceIncludesVat"))!;
  assert.ok(basis && vat, "both assumptions are offered for confirmation");
  assert.deepEqual(basis.targets, ["r4", "r5", "r6", "r7", "r8"], "one group per distinct inferred value (the bm rows form their own)");
  assert.equal(detail.reviewed.filter((r) => r.bulkEligible).length, 0, "nothing with an unconfirmed inferred value is bulk-eligible");
  await assert.rejects(review({ target: "offer", action: "bulk" }), { status: 400 });

  await review({ target: "offer", action: "confirm_assumption", field: "priceBasisUnit", value: basis.value });
  detail = (await records.getDocumentDetail(A, docId))!;
  assert.ok(basis.targets.every((t) => detail.reviewed.find((r) => r.target === t)!.fields.priceBasisQuantity.approved), "both basis fields confirmed together");
  assert.equal(detail.reviewed.filter((r) => r.bulkEligible).length, 0, "VAT basis is still unconfirmed");
  await review({ target: "offer", action: "confirm_assumption", field: "priceIncludesVat", value: vat.value });
  detail = (await records.getDocumentDetail(A, docId))!;
  const eligible = detail.reviewed.filter((r) => r.bulkEligible && !r.approved).map((r) => r.target);
  assert.ok(eligible.includes("r5"), "a clean ks row becomes bulk-eligible after both confirmations");
  assert.ok(!eligible.includes("r7") && !eligible.includes("r8"), "rows with findings stay out of bulk approval");
  await review({ target: "offer", action: "bulk" });
  detail = (await records.getDocumentDetail(A, docId))!;
  const events = detail.reviewHistory.filter((e) => e.field === "priceIncludesVat" && e.action === "approve");
  assert.ok(events.length >= vat.targets.length && events.every((e) => e.actor === "reviewer"), "every confirmation is an attributed event");
  await assert.rejects(review({ target: "offer", action: "confirm_assumption", field: "priceIncludesVat", value: vat.value }), { status: 409 }, "a confirmed assumption cannot be confirmed twice");
});

test("review decisions survive reprocessing when evidence is unchanged and are re-opened when it changes", { skip }, async () => {
  await parkJobs();
  const projectId = await project(A, "Reprocess");
  const bytes = new Uint8Array(readFileSync(new URL("../../eval/fixtures/elmat-katalog.csv", import.meta.url)));
  const { id: docId } = await records.createUpload(A, { projectId, supplierName: "ELMAT", filename: "katalog.csv", bytes }, storage);
  await runJob((await docJobs.claimJob("w"))!, csvProvider, storage);
  let detail = (await records.getDocumentDetail(A, docId))!;
  const runId = detail.version.currentRunId!;
  const review = (body: Record<string, unknown>) => reviewDocument(A, "reviewer", docId, { runId: detail.version.currentRunId, revision: detail.reviewRevision, ...body });

  // Row 7 has an ambiguous price ("1.150"): correct it, then approve everything.
  await review({ target: "r7", action: "correct", field: "unitPrice", value: "1150" });
  detail = (await records.getDocumentDetail(A, docId))!;
  // Row 8 has no price in the file; the reviewer enters the quoted one.
  await review({ target: "r8", action: "correct", field: "unitPrice", value: "120" });
  detail = (await records.getDocumentDetail(A, docId))!;
  for (const r of detail.reviewed.filter((r) => !r.approved)) {
    await review({ target: r.target, action: "approve_record" });
    detail = (await records.getDocumentDetail(A, docId))!;
  }
  assert.ok(detail.reviewed.every((r) => r.approved), "all records approved");
  assert.equal(detail.version.status, "completed");
  await assert.rejects(review({ target: "r2", action: "approve", field: "unit", revision: 0 }), { status: 409 }, "stale revision");

  // Reprocess the same file: same evidence, so every decision carries over.
  await records.reprocessDocument(A, docId);
  await runJob((await docJobs.claimJob("w"))!, csvProvider, storage);
  detail = (await records.getDocumentDetail(A, docId))!;
  assert.notEqual(detail.version.currentRunId, runId, "the new run is current (2307b7c pinned the old one)");
  assert.ok(detail.reviewed.every((r) => r.approved), "decisions carried to the new run");
  assert.equal(detail.reviewed.find((r) => r.target === "r7")!.fields.unitPrice.value, "1150", "correction carried");
  assert.ok(detail.reviewed.find((r) => r.target === "r2")!.fields.unitPrice.carried);
  assert.equal(detail.version.status, "completed");

  // A new extraction reads a different price for r2: that approval must not carry.
  const [doc] = await db().select().from(schema.documents).where(sql`id = ${docId}`);
  const current = await db().select().from(schema.extractedLineItems).where(sql`offer_id = ${detail.offer!.id}`);
  const newRun = await addRun(A, projectId, doc.supplierId, detail.version.id, []);
  const [newOffer] = await db().select().from(schema.extractedOffers).where(sql`run_id = ${newRun}`);
  await db().update(schema.extractedOffers).set({ pricesIncludeVat: detail.offer!.pricesIncludeVat, currency: detail.offer!.currency, evidence: detail.offer!.evidence }).where(sql`id = ${newOffer.id}`);
  await db().insert(schema.extractedLineItems).values(current.map(({ id, offerId, ...item }) => (void id, void offerId, item.sourceRowId === "r2"
    ? { ...item, offerId: newOffer.id, unitPrice: "19.200000", evidence: { ...item.evidence, unit_price: { ...item.evidence.unit_price, original: "19,20", value: "19.20" } } }
    : { ...item, offerId: newOffer.id })));
  detail = (await records.getDocumentDetail(A, docId))!;
  const r2 = detail.reviewed.find((r) => r.target === "r2")!;
  assert.equal(r2.fields.unitPrice.state, "changed");
  assert.equal(r2.fields.unitPrice.value, "19.200000", "the new machine value is shown, not the old approval");
  assert.equal(r2.approved, false);
  assert.deepEqual(r2.changed, ["unitPrice"]);
  assert.ok(r2.fields.description.approved, "unchanged fields keep their approval");
  assert.ok(detail.reviewed.filter((r) => r.target !== "r2").every((r) => r.approved));
  assert.equal(detail.version.status, "needs_review");
  assert.equal((await records.listDocuments(A, { documentId: docId }))[0].reviewCount, 1);
});

// --- defect 1: fairness --------------------------------------------------------

test("a project waiting for extraction does not starve other projects", { skip }, async () => {
  await park();
  const busy = await project(A, "Busy");
  const ready = await project(A, "Ready");
  await seedDoc(A, busy, "Busy supplier", [{ description: "Kabel CYKY-J 3x1,5" }], "extracting");
  await seedDoc(A, ready, "Ready supplier", [{ description: "Kabel CYKY-J 3x1,5" }]);
  await q.enqueueMatching(db(), A, busy);
  await q.enqueueMatching(db(), A, ready);
  const run = await q.claimMatchingRun("w1");
  assert.equal(run?.projectId, ready, "the older run of the busy project is skipped, not waited on");
  assert.equal(await q.claimMatchingRun("w2"), null, "busy project stays queued; nothing else to claim");
  await svc.runMatchingJob(run!, svc.matchingConfig(null));
  await db().update(schema.documentVersions).set({ status: "completed" }).where(sql`status = 'extracting'`);
  assert.equal((await q.claimMatchingRun("w1"))?.projectId, busy, "claimed once its documents are ready");
});

test("bounded batches requeue at the back, so a large project cannot monopolize workers", { skip }, async () => {
  await park();
  const large = await project(A, "Large");
  const small = await project(A, "Small");
  await seedDoc(A, large, "Large supplier", ["a", "b", "c", "d", "e"].map((x) => ({ description: `Svorka ${x} WAGO 221-41${x}` })));
  await seedDoc(A, small, "Small supplier", [{ description: "Svorka WAGO 221-412" }]);
  await q.enqueueMatching(db(), A, large);
  await new Promise((r) => setTimeout(r, 5));
  await q.enqueueMatching(db(), A, small);
  const config = svc.matchingConfig(null, { batchSize: 2 });
  assert.equal((await work(config)).run.projectId, large);
  assert.equal((await work(config)).run.projectId, small, "the continuation waits behind the other project");
  assert.equal((await work(config)).run.projectId, large);
  const last = await work(config);
  assert.equal(last.run.projectId, large);
  assert.equal(await q.claimMatchingRun("w"), null, "done after ceil(5/2) batches");
  const statuses = await db().select({ s: sp.matchStatus }).from(sp).where(sql`${sp.description} like 'Svorka % WAGO%'`);
  assert.ok(statuses.every((r) => r.s !== "unmatched"), "every product evaluated");
});

// --- defects 2 and 3: lock order and lock-free reads --------------------------

test("reads take no locks: matching state loads while writers hold row locks", { skip }, async () => {
  await park();
  const projectId = await project(A, "Locks");
  await seedDoc(A, projectId, "Lock supplier 1", [{ description: "Jistič B16/1 6 kA", ...OEZ }]);
  await seedDoc(A, projectId, "Lock supplier 2", [{ description: "Jistič OEZ B16 1P 6kA", ...OEZ }]);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  const release = Promise.withResolvers<void>();
  const held = db().transaction(async (tx) => {
    await tx.execute(sql`select id from projects where id = ${projectId} for update`);
    await tx.execute(sql`select v.id from document_versions v join documents d on d.id = v.document_id where d.project_id = ${projectId} for update`);
    await tx.execute(sql`select id from supplier_products where workspace_id = ${A} for update`);
    await tx.execute(sql`select id from matching_runs where project_id = ${projectId} for update`);
    await release.promise;
  });
  await new Promise((r) => setTimeout(r, 50));
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("getMatching blocked on a lock")), 3000));
  const state = await Promise.race([svc.getMatching(A, projectId), timeout]) as Awaited<ReturnType<typeof svc.getMatching>>;
  assert.equal(state.items.length, 2);
  release.resolve();
  await held;
});

test("concurrent matching runs, human decisions and reviews do not deadlock", { skip }, async () => {
  await park();
  const projectId = await project(A, "Concurrency");
  const docs = await Promise.all(["C1", "C2", "C3"].map((s) => seedDoc(A, projectId, `Concurrent ${s}`, [{ description: "Jistič B16/1 6 kA", ...OEZ }, { description: `Zásuvka Tango bílá ${s}` }])));
  await q.enqueueMatching(db(), A, projectId);
  await work();
  const state = await svc.getMatching(A, projectId);
  const pending = state.items.filter((i) => i.candidates.length);
  const errors: unknown[] = [];
  const guard = (p: Promise<unknown>) => p.catch((e) => { if (!(e instanceof records.RequestError && e.status === 409)) errors.push(e); });
  for (let round = 0; round < 5; round++) {
    await q.enqueueMatching(db(), A, projectId);
    const run = await q.claimMatchingRun(`w${round}`);
    const detail = (await records.getDocumentDetail(A, docs[round % 3].docId))!;
    await Promise.all([
      run && guard(svc.runMatchingJob(run, svc.matchingConfig(null))),
      ...pending.map((item) => guard(svc.decideMatch(A, "reviewer", projectId, { supplierProductId: item.id, action: "reopen", reason: "test", expected: { status: item.status, productId: item.productId } }))),
      guard(reviewDocument(A, "reviewer", docs[round % 3].docId, { runId: detail.version.currentRunId, revision: detail.reviewRevision, target: "r2", action: "approve", field: "description" })),
    ]);
    const fresh = await svc.getMatching(A, projectId);
    pending.splice(0, pending.length, ...fresh.items.filter((i) => i.candidates.length));
  }
  assert.deepEqual(errors.map((e) => String((e as Error).message ?? e)), [], "no deadlock (40P01) or other failure");
});

// --- idempotency, retries, recovery --------------------------------------------

test("matching is idempotent, a reclaimed run cannot commit, and a crashed run is recovered", { skip }, async () => {
  await park();
  const projectId = await project(A, "Idempotent");
  await seedDoc(A, projectId, "Idem 1", [{ description: "Jistič B16/1 6 kA", ...OEZ }]);
  await seedDoc(A, projectId, "Idem 2", [{ description: "Circuit breaker B16 1P 6kA", ...OEZ }]);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  const count = async () => (await db().execute<{ n: number }>(sql`select count(*)::int as n from match_decisions d join supplier_products s on s.id = d.supplier_product_id where s.description in ('Jistič B16/1 6 kA', 'Circuit breaker B16 1P 6kA') and s.workspace_id = ${A}`))[0].n;
  const decisions = await count();
  assert.ok(decisions >= 1);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  assert.equal(await count(), decisions, "a second run with the same sources writes no new decisions");

  await q.enqueueMatching(db(), A, projectId);
  const crashed = (await q.claimMatchingRun("dead"))!;
  await db().execute(sql`update matching_runs set locked_at = now() - interval '2 hours' where id = ${crashed.id}`);
  assert.equal(await q.recoverStaleRuns(3600), 1);
  const retried = (await q.claimMatchingRun("alive"))!;
  assert.equal(retried.id, crashed.id);
  assert.equal(retried.attempts, 2);
  assert.equal(await svc.runMatchingJob(crashed, svc.matchingConfig(null)), "lost", "the stale attempt cannot commit");
  assert.equal(await svc.runMatchingJob(retried, svc.matchingConfig(null)), "committed");

  await q.enqueueMatching(db(), A, projectId);
  const failing = (await q.claimMatchingRun("w"))!;
  await q.failRun(failing, "boom");
  const [requeued] = await db().select().from(schema.matchingRuns).where(sql`id = ${failing.id}`);
  assert.equal(requeued.status, "queued");
  assert.ok(requeued.runAfter > new Date(), "backoff");
});

test("a sources change between compute and commit discards the result and queues a fresh run", { skip }, async () => {
  await park();
  const projectId = await project(A, "Fingerprint");
  const doc = await seedDoc(A, projectId, "FP 1", [{ description: "Krabice KU 68" }]);
  await q.enqueueMatching(db(), A, projectId);
  const run = (await q.claimMatchingRun("w"))!;
  const snapshot = await svc.projectSources(db(), A, projectId);
  const detail = (await records.getDocumentDetail(A, doc.docId))!;
  await reviewDocument(A, "reviewer", doc.docId, { runId: detail.version.currentRunId, revision: 0, target: "r2", action: "approve", field: "description" });
  assert.equal(await svc.commitMatches(db(), run, snapshot.fingerprint, [], {}, null), "discarded");
  const rows = await db().select().from(schema.matchingRuns).where(sql`project_id = ${projectId}`);
  assert.equal(rows.find((r) => r.id === run.id)?.status, "succeeded");
  assert.equal((rows.find((r) => r.id === run.id)?.result as { discarded: string }).discarded, "sources_changed");
  assert.ok(rows.some((r) => r.status === "queued"), "a fresh run is queued");
});

// --- identity decisions --------------------------------------------------------

test("verified identifiers auto-link; lexical similarity and packaging need review; conflicts never link", { skip }, async () => {
  await reset();
  const projectId = await project(A, "Identity");
  await seedDoc(A, projectId, "Id 1", [{ description: "Jistič B16/1 6 kA", ...OEZ }, { description: "CYKY-J 3x2,5 100 m", manufacturer: "PRAKAB", mpn: "00125" }, { description: "Zásuvka Tango bílá" }]);
  await seedDoc(A, projectId, "Id 2", [{ description: "Jistič OEZ B16 1P 6kA", manufacturer: "OEZ s.r.o.", mpn: "LTN16B1", ean: OEZ.ean }, { description: "Kabel CYKY-J 3x2.5 50 m", manufacturer: "PRAKAB", mpn: "00125" }, { description: "Zásuvka Tango bílá 230V" }]);
  await seedDoc(A, projectId, "Id 3", [{ description: "Jistič B16/1 10 kA", ...OEZ }]);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  const state = await svc.getMatching(A, projectId);
  const by = (supplier: string, text: string) => state.items.find((i) => i.supplier === supplier && i.description.startsWith(text))!;
  const b1 = by("Id 1", "Jistič"), b2 = by("Id 2", "Jistič"), b3 = by("Id 3", "Jistič");
  assert.equal(b1.productId === b2.productId, true, "same GTIN + attributes → one canonical product");
  assert.ok([b1.status, b2.status].includes("auto_linked"));
  assert.notEqual(b3.productId, b1.productId, "10 kA vs 6 kA is never linked");
  assert.ok(b3.candidates.every((c) => c.verdict === "incompatible" || c.productId !== b1.productId));
  const c2 = by("Id 2", "Kabel");
  assert.equal(c2.status, "pending", "same part number, different drum length → review");
  assert.match(c2.candidates[0].explanation, /balení/);
  const s2 = by("Id 2", "Zásuvka");
  assert.equal(s2.status, "pending", "similar names without identifiers → review, never automatic");
  assert.ok(b2.history.length >= 1 || b1.history.length >= 1, "automatic link is in the audit log");
  assert.deepEqual(Object.keys(state.summary).sort(), ["auto_linked", "confirmed", "distinct", "offerLines", "pending", "products", "unevaluated"]);

  // Human decisions: confirm the cable, reject the socket, refuse a technical conflict.
  const decide = (item: typeof c2, action: string, productId?: string) => svc.decideMatch(A, "buyer@example", projectId, { supplierProductId: item.id, action, productId, reason: "checked against datasheet", expected: { status: item.status, productId: item.productId } });
  await decide(c2, "confirm", c2.candidates[0].productId);
  await decide(s2, "reject", s2.candidates[0].productId);
  const conflict = b3.candidates.find((c) => c.verdict === "incompatible");
  if (conflict) await assert.rejects(decide(b3, "confirm", conflict.productId), { status: 409 });
  await assert.rejects(decide(c2, "reopen"), { status: 409 }, "stale expected state");
  await q.enqueueMatching(db(), A, projectId);
  await work(svc.matchingConfig(createEmbedder(mockEmbeddings(16), { timeoutMs: 1000, maxAttempts: 1 })));
  const after = await svc.getMatching(A, projectId);
  const c2after = after.items.find((i) => i.id === c2.id)!;
  assert.equal(c2after.status, "confirmed", "human decision is not recomputed");
  assert.equal(c2after.history.at(-1)!.actor, "buyer@example");
  const c1after = after.items.find((i) => i.supplier === "Id 1" && i.description.startsWith("CYKY"))!;
  assert.equal(c1after.status, "confirmed", "the pending member confirmed against is settled by the same decision, not evicted by the next run");
  assert.equal(c1after.productId, c2after.productId);
  assert.match(c1after.history.at(-1)!.reason, /Potvrzeno spolu s/);
  const s2after = after.items.find((i) => i.id === s2.id)!;
  assert.ok(s2after.candidates.find((c) => c.productId === s2.candidates[0].productId)!.rejected);
});

test("confirmed links survive reprocessing with identical evidence; changed identity needs review", { skip }, async () => {
  await reset();
  const projectId = await project(A, "Survive");
  const one = await seedDoc(A, projectId, "Sv 1", [{ description: "Hmoždinka 8x40 nylon", manufacturer: "Fischer", mpn: "SX 8x40" }]);
  await seedDoc(A, projectId, "Sv 2", [{ description: "Hmoždinka nylonová 8x40", manufacturer: "fischer", mpn: "SX8X40" }]);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  let item = (await svc.getMatching(A, projectId)).items.find((i) => i.supplier === "Sv 2")!;
  if (item.status !== "auto_linked")
    await svc.decideMatch(A, "buyer", projectId, { supplierProductId: item.id, action: "confirm", productId: item.candidates[0].productId, reason: "ok", expected: { status: item.status, productId: item.productId } });
  const linkedTo = (await status(A, "Hmoždinka nylonová 8x40")).productId;

  // Reprocess Sv 1 with identical rows: same identity key, links unchanged.
  await addRun(A, projectId, one.supplierId, one.versionId, [{ description: "Hmoždinka 8x40 nylon", manufacturer: "Fischer", mpn: "SX 8x40" }]);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  assert.equal((await status(A, "Hmoždinka nylonová 8x40")).productId, linkedTo);
  item = (await svc.getMatching(A, projectId)).items.find((i) => i.supplier === "Sv 1")!;
  assert.equal(item.productId, linkedTo);

  // Reprocess with a different size: a new supplier product that is re-evaluated, the old link stays in history.
  await addRun(A, projectId, one.supplierId, one.versionId, [{ description: "Hmoždinka 8x50 nylon", manufacturer: "Fischer", mpn: "SX 8x50" }]);
  await q.enqueueMatching(db(), A, projectId);
  await work();
  const changed = (await svc.getMatching(A, projectId)).items.find((i) => i.supplier === "Sv 1")!;
  assert.equal(changed.description, "Hmoždinka 8x50 nylon");
  assert.notEqual(changed.productId, linkedTo, "8x50 is not linked to the 8x40 product");
  assert.ok((await status(A, "Hmoždinka 8x40 nylon")), "the old supplier product and its decisions remain auditable");
});

// --- isolation -------------------------------------------------------------------

test("workspaces never see each other's products, candidates or decisions", { skip }, async () => {
  await park();
  const pa = await project(A, "Iso A");
  const pb = await project(B, "Iso B");
  await seedDoc(A, pa, "Iso supplier A", [{ description: "Vypínač Tango řazení 1", ean: "8595045600019" }]);
  await seedDoc(B, pb, "Iso supplier B", [{ description: "Vypínač Tango řazení 1", ean: "8595045600019" }]);
  await seedDoc(B, pb, "Iso supplier B2", [{ description: "Vypínač Tango řazení 1 bílý", ean: "8595045600019" }]);
  for (const [ws, p] of [[A, pa], [B, pb]] as const) { await q.enqueueMatching(db(), ws, p); await work(); }
  const a = (await svc.getMatching(A, pa)).items[0];
  const foreign = new Set((await db().select({ id: schema.products.id }).from(schema.products).where(sql`workspace_id = ${B}`)).map((r) => r.id));
  assert.ok(foreign.size > 0);
  assert.ok(a.candidates.every((c) => !foreign.has(c.productId)), "B's identical product is never a candidate in A");
  const hits = await retrieve(db(), { workspaceId: A, supplierId: "00000000-0000-4000-8000-000000000000", normalizedText: "vypinac tango razeni 1", keys: ["gtin:08595045600019"], category: "other" }, 10, { identifier: true, lexical: true, semantic: false });
  const ids = new Set((await db().select({ id: sp.id }).from(sp).where(sql`${sp.workspaceId} = ${A}`)).map((r) => r.id));
  assert.ok(hits.every((h) => ids.has(h.supplierProductId)));
  await assert.rejects(svc.getMatching(B, pa), { status: 404 });
  await assert.rejects(svc.decideMatch(B, "x", pb, { supplierProductId: a.id, action: "reopen", reason: "x", expected: { status: a.status, productId: a.productId } }), { status: 404 });
});

// --- pgvector -----------------------------------------------------------------------

test("pgvector embeddings are per model, idempotent, re-indexed on change, and failures degrade explicitly", { skip }, async () => {
  await park();
  const projectId = await project(A, "Vectors");
  await seedDoc(A, projectId, "Vec 1", [{ description: "Svítidlo LED panel 600x600 40W" }, { description: "Kabelový žlab 50x50" }]);
  await seedDoc(A, projectId, "Vec 2", [{ description: "LED panel 60x60 cm 40 W svítidlo" }]);
  const embedder = createEmbedder(mockEmbeddings(16), { timeoutMs: 1000, maxAttempts: 1 });
  await q.enqueueMatching(db(), A, projectId);
  const { run } = await work(svc.matchingConfig(embedder));
  const [done] = await db().select().from(schema.matchingRuns).where(sql`id = ${run.id}`);
  assert.deepEqual((done.result as { channels: string[] }).channels, ["identifier", "lexical", "semantic"]);
  assert.equal((done.result as { embeddingModel: string }).embeddingModel, "mock:hash-bow:16");

  const again = await indexEmbeddings(db(), embedder, A);
  assert.equal(again.embedded, 0, "unchanged representations are skipped");
  const [panel] = await db().select().from(sp).where(sql`${sp.description} = 'LED panel 60x60 cm 40 W svítidlo'`);
  await db().update(sp).set({ representation: `${panel.representation} | změna` }).where(sql`id = ${panel.id}`);
  assert.equal((await indexEmbeddings(db(), embedder, A)).embedded, 1, "changed text is re-embedded");

  const other = createEmbedder(mockEmbeddings(8), { timeoutMs: 1000, maxAttempts: 1 });
  const total = (await db().select({ id: sp.id }).from(sp).where(sql`${sp.workspaceId} = ${A}`)).length;
  assert.equal((await indexEmbeddings(db(), other, A)).embedded, total, "a new model indexes everything into its own space");
  const query = { workspaceId: A, supplierId: "00000000-0000-4000-8000-000000000000", normalizedText: "", keys: [], category: "other" };
  const [vector] = await other.embed(["LED panel"]);
  const hits = await semanticChannel(db(), { ...query, embedding: vector, modelKey: other.key }, 50);
  assert.equal(hits.length, total);
  assert.deepEqual(await semanticChannel(db(), { ...query, embedding: vector, modelKey: embedder.key }, 50), [], "an 8-dim query never meets 16-dim vectors");
  await assert.rejects(db().execute(sql`insert into product_embeddings (supplier_product_id, workspace_id, model_key, dimensions, input_hash, embedding) values (${panel.id}, ${A}, 'bad', 3, 'x', '[1,2]')`), "dimension check constraint");

  const broken = createEmbedder({ ...mockEmbeddings(16), embed: async () => { throw new ProviderError("down", "unavailable"); } }, { timeoutMs: 1000, maxAttempts: 1 });
  await db().update(sp).set({ representation: `${panel.representation} | znovu` }).where(sql`id = ${panel.id}`);
  await q.enqueueMatching(db(), A, projectId);
  const failed = await work(svc.matchingConfig(broken));
  assert.equal(failed.outcome, "committed", "matching continues without the semantic channel");
  const [diag] = await db().select().from(schema.matchingRuns).where(sql`id = ${failed.run.id}`);
  assert.equal((diag.result as { semanticUnavailable: string }).semanticUnavailable, "unavailable");
  assert.deepEqual((diag.result as { channels: string[] }).channels, ["identifier", "lexical"]);
});

test("only candidates with an identifier, close wording or a shared specification open a review", async () => {
  const { classifyPair, normalizeProduct } = await import("../lib/matching/engine.ts");
  const n = (description: string) => normalizeProduct({ supplierId: "s", description, trusted: { description: true } });
  const cand = (a: string, b: string, channels: Record<string, number | null>) =>
    ({ productId: "p", rank: 1, channels, classification: classifyPair(n(a), n(b)), rejected: false });
  // A semantic neighbour with nothing in common stays out of the review queue.
  assert.equal(svc.plausible(cand("Svorkovnice WAGO 221", "Lišta DIN 35 mm", { identifier: null, lexicalScore: 0.12, semantic: 1 })), false);
  assert.equal(svc.plausible(cand("Svorkovnice WAGO 221", "Svorkovnice WAGO 221-413", { identifier: null, lexicalScore: 0.7 })), true);
  assert.equal(svc.plausible(cand("Jistič B16 1P", "Circuit breaker B16 1-pole", { identifier: null, lexicalScore: 0.2, semantic: 1 })), true);
  assert.equal(svc.plausible(cand("Jistič B16", "Jistič LTN", { identifier: 1, lexicalScore: null })), true);
});
