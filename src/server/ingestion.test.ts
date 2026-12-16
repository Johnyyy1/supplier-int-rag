// Integration tests against a real PostgreSQL. Set TEST_DATABASE_URL to a
// migrated, disposable database (it is truncated); skipped otherwise.
// The provider here is a deterministic test double: these tests cover
// persistence and the job lifecycle, not model quality (see eval/).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { sql } from "drizzle-orm";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
if (url) process.env.DATABASE_URL = url;
if (url) await (await import("./db/disposable.ts")).assertDisposable(url);

const { getDb, closeDb, schema } = await import("./db/client.ts");
const records = await import("./records.ts");
const jobs = await import("./jobs.ts");
const { runJob } = await import("./worker.ts");
const { localStorage } = await import("./storage.ts");
const { ProviderError } = await import("./ai/core.ts");
import type { ModelClient } from "./ai/client.ts";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../eval/fixtures/${name}`, import.meta.url)));
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
let dir: string;
let storage: ReturnType<typeof localStorage>;

/** Cites the CSV fixture's cells the way a model would. */
const csvProvider: ModelClient = {
  name: "test",
  model: "fixed-citations",
  async generate({ schema: outputSchema }) {
    const shape = (outputSchema as unknown as { shape: Record<string, unknown> }).shape;
    if ("items" in shape)
      return {
        items: [2, 3, 7].map((row) => ({
          row: `r${row}`,
          description: `r${row}c2`,
          manufacturer: `r${row}c3`,
          mpn: `r${row}c4`,
          supplier_code: `r${row}c1`,
          ean: null,
          quantity: null,
          unit: `r${row}c5`,
          package_size: null,
          unit_price: `r${row}c6`,
          price_unit: `r${row}c5`,
          total_price: null,
          vat: null,
          moq: null,
          currency: `r${row}c7`,
          delivery_time: `r${row}c8`,
        })),
      } as never;
    return { supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: "r1c6", payment_terms: null, delivery_terms: null } as never;
  },
};

before(async () => {
  if (skip) return;
  dir = await mkdtemp(path.join(tmpdir(), "si-test-"));
  storage = localStorage(dir);
  const db = getDb();
  await db.execute(sql`truncate workspaces, projects, suppliers, documents, document_versions, processing_jobs, extraction_runs, extracted_offers, extracted_line_items cascade`);
  await db.insert(schema.workspaces).values([
    { id: A, name: "A" },
    { id: B, name: "B" },
  ]);
});

after(async () => {
  if (skip) return;
  await closeDb();
  await rm(dir, { recursive: true, force: true });
});

/** Earlier tests leave queued jobs behind; park them so each test claims its own. */
const clearQueue = () => getDb().execute(sql`update processing_jobs set status = 'failed' where status in ('queued', 'running')`);

const upload = (workspace: string, projectId: string, filename: string, bytes: Uint8Array, supplierName = "ELMAT distribuce s.r.o.") =>
  records.createUpload(workspace, { projectId, supplierName, filename, bytes }, storage);

test("workspaces cannot see or write each other's data", { skip }, async () => {
  const project = await records.createProject(A, { name: "Kabely", baseCurrency: "CZK" });
  const doc = await upload(A, project.id, "katalog.csv", fixture("elmat-katalog.csv"));
  assert.equal(await records.getProject(B, project.id), null);
  assert.deepEqual(await records.listDocuments(B), []);
  assert.equal(await records.getDocumentDetail(B, doc.id), null);
  assert.equal(await records.getDocumentFile(B, doc.id, storage), null);
  await assert.rejects(upload(B, project.id, "x.csv", fixture("elmat-katalog.csv")), { status: 404 });
  await assert.rejects(records.reprocessDocument(B, doc.id), { status: 404 });
  const file = await records.getDocumentFile(A, doc.id, storage);
  assert.deepEqual(file?.bytes, fixture("elmat-katalog.csv"));
});

test("uploads are checked by content, not by name or MIME type", { skip }, async () => {
  const project = await records.createProject(A, { name: "Validace", baseCurrency: "CZK" });
  await assert.rejects(upload(A, project.id, "nabidka.docx", fixture("elmat-katalog.csv")), { status: 415 });
  await assert.rejects(upload(A, project.id, "fake.pdf", fixture("poskozeny.pdf")), { status: 415 });
  await assert.rejects(upload(A, project.id, "cenik.xlsx", fixture("elektro-novak-nabidka.pdf")), { status: 415 });
  await assert.rejects(upload(A, project.id, "empty.csv", new Uint8Array()), { status: 415 });
  await upload(A, project.id, "a.csv", fixture("elmat-katalog.csv"), "Elmat Distribuce s.r.o.");
  await assert.rejects(upload(A, project.id, "b.csv", fixture("elmat-katalog.csv")), { status: 409 });
  // Same supplier name with different case/diacritics stays one identity.
  const suppliers = await records.listSuppliers(A);
  assert.equal(suppliers.filter((s) => records.normalizeName(s.name) === "elmat distribuce s.r.o.").length, 1);
});

test("a workspace cannot queue more extraction work than its cap; other workspaces are unaffected", { skip }, async () => {
  await clearQueue();
  process.env.MAX_PENDING_JOBS_PER_WORKSPACE = "1";
  try {
    const a = await records.createProject(A, { name: "Fronta A", baseCurrency: "CZK" });
    const b = await records.createProject(B, { name: "Fronta B", baseCurrency: "CZK" });
    await upload(A, a.id, "first.csv", fixture("elmat-katalog.csv"));
    await assert.rejects(upload(A, a.id, "second.csv", new TextEncoder().encode("kód;název\nX;Y\n")), { status: 429 });
    await upload(B, b.id, "b.csv", fixture("elmat-katalog.csv"));
  } finally {
    delete process.env.MAX_PENDING_JOBS_PER_WORKSPACE;
    await clearQueue();
  }
});

test("a job is processed once, results persist, and reprocessing keeps history", { skip }, async () => {
  await clearQueue();
  const project = await records.createProject(A, { name: "Životní cyklus", baseCurrency: "CZK" });
  const doc = await upload(A, project.id, "katalog.csv", fixture("elmat-katalog.csv"), "Jiný dodavatel");
  const job = await jobs.claimJob("w1");
  assert.ok(job);
  assert.equal(await jobs.claimJob("w2"), null, "a running job cannot be claimed twice");
  await runJob(job, csvProvider, storage);

  let detail = await records.getDocumentDetail(A, doc.id);
  assert.equal(detail?.version.status, "needs_review"); // row 7 has an ambiguous price
  assert.equal(detail?.items.length, 7, "the recognized CSV table yields every row, not only the stub's citations");
  assert.equal(detail?.runs[0].diagnostics.itemsMethod, "table");
  assert.equal(detail?.offer?.currency, "CZK");
  const ambiguous = detail!.items.find((item) => item.sourceRowId === "r7")!;
  assert.equal(ambiguous.unitPrice, null);
  assert.ok(ambiguous.issues.some((issue) => issue.code === "ambiguous_number"));
  assert.equal(detail!.items[0].evidence.unit_price.locator?.kind, "csv");

  await records.reprocessDocument(A, doc.id);
  await assert.rejects(records.reprocessDocument(A, doc.id), { status: 409 }, "no duplicate queued jobs");
  const again = await jobs.claimJob("w1");
  await runJob(again!, csvProvider, storage);
  detail = await records.getDocumentDetail(A, doc.id);
  assert.equal(detail?.runs.length, 2, "previous run is kept");
  assert.equal(detail?.items.length, 7, "current run shows its own items, no duplicates");
  const [{ total }] = await getDb().execute<{ total: number }>(sql`select count(*)::int as total from extracted_line_items`);
  assert.equal(total, 14);
});

test("permanent failures fail at once; transient ones back off and retry", { skip }, async () => {
  await clearQueue();
  const project = await records.createProject(A, { name: "Chyby", baseCurrency: "CZK" });
  const scan = await upload(A, project.id, "sken.pdf", fixture("sken-nabidka.pdf"), "Sken s.r.o.");
  await runJob((await jobs.claimJob("w1"))!, csvProvider, storage);
  let detail = await records.getDocumentDetail(A, scan.id);
  assert.equal(detail?.version.status, "failed");
  assert.equal(detail?.version.errorCode, "ocr_required");
  assert.equal(detail?.runs[0].status, "failed");

  const xlsx = await upload(A, project.id, "cenik.xlsx", fixture("kabelshop-cenik.xlsx"), "KabelShop");
  const flaky: ModelClient = { ...csvProvider, generate: async () => Promise.reject(new ProviderError("timeout", true)) };
  await runJob((await jobs.claimJob("w1"))!, flaky, storage);
  detail = await records.getDocumentDetail(A, xlsx.id);
  assert.equal(detail?.version.status, "queued");
  assert.equal(detail?.activeJob?.attempts, 1);
  assert.equal(await jobs.claimJob("w1"), null, "backoff delays the retry");

  // A worker that died mid-job is recovered by its lock age.
  await getDb().execute(sql`update processing_jobs set run_after = now() where status = 'queued'`);
  await jobs.claimJob("w-dead");
  await getDb().execute(sql`update processing_jobs set locked_at = now() - interval '2 hours' where status = 'running'`);
  assert.equal(await jobs.recoverStaleJobs(3600), 1);
  const reclaimed = await jobs.claimJob("w1");
  assert.equal(reclaimed?.attempts, 3);
  await runJob(reclaimed!, flaky, storage);
  detail = await records.getDocumentDetail(A, xlsx.id);
  assert.equal(detail?.version.status, "failed", "out of attempts");
  assert.equal(detail?.version.errorCode, "extraction_failed");
});

test("a reclaimed attempt cannot change the new attempt or commit duplicate results", { skip }, async () => {
  await clearQueue();
  const project = await records.createProject(A, { name: "Reclaimed attempt", baseCurrency: "CZK" });
  const doc = await upload(A, project.id, "catalog.csv", fixture("elmat-katalog.csv"));
  const old = (await jobs.claimJob("old"))!;
  await getDb().execute(sql`update processing_jobs set locked_at = now() - interval '2 hours' where id = ${old.id}`);
  await jobs.recoverStaleJobs(3600);
  const current = (await jobs.claimJob("new"))!;
  await jobs.retryJob(old, "stale");
  await jobs.failJob(old, { code: "stale", message: "stale" });
  assert.equal((await records.getDocumentDetail(A, doc.id))?.activeJob?.status, "running");
  await runJob(current, csvProvider, storage);
  const before = await records.getDocumentDetail(A, doc.id);
  await jobs.setStage(old, "parsing");
  await runJob(old, csvProvider, storage);
  const after = await records.getDocumentDetail(A, doc.id);
  assert.equal(after?.version.currentRunId, before?.version.currentRunId);
  assert.equal(after?.runs.length, 1);
  assert.equal(after?.items.length, 7);
  assert.equal(after?.version.status, "needs_review");
});

test("project counts include only their own documents and extracted items", { skip }, async () => {
  await clearQueue();
  const project = await records.createProject(A, { name: "Counts", baseCurrency: "CZK" });
  await upload(A, project.id, "catalog.csv", fixture("elmat-katalog.csv"));
  await runJob((await jobs.claimJob("counts"))!, csvProvider, storage);
  const listed = (await records.listProjects(A)).find((p) => p.id === project.id)!;
  assert.equal(listed.documentCount, 1);
  assert.equal(listed.supplierCount, 1);
  assert.equal((await records.getProject(A, project.id))!.offers[0].itemCount, 7);
});

test("commercial review, comparison snapshots, carry-forward and soft deletion", { skip }, async () => {
  await clearQueue();
  const { reviewTerm } = await import("./commercial/store.ts");
  const { createRequest, getRequest } = await import("./procurement/requests.ts");
  const { buildEngineInput } = await import("./procurement/inputs.ts");
  const project = await records.createProject(A, { name: "Terms", baseCurrency: "CZK" });
  const bytes = Buffer.concat([Buffer.from("Shipping 250 CZK;;;;;;;\r\n"), fixture("elmat-katalog.csv")]);
  const doc = await upload(A, project.id, "terms.csv", bytes, "Terms supplier");
  const { searchChunks, retrieveEvidence, assembleContext, chunkIndexStatus, indexChunkEmbeddings } = await import("./retrieval/documents.ts");
  const { embedderFromEnv } = await import("./ai/embeddings.ts");
  const embedder = embedderFromEnv({ AI_EMBEDDINGS_PROVIDER: "mock", AI_EMBEDDINGS_MODEL: "test", AI_EMBEDDINGS_DIMENSIONS: "8" })!;
  const failing = { ...embedder, async embed(): Promise<number[][]> { throw Error("unavailable"); } };
  const processRun = async () => {
    await runJob((await jobs.claimJob("terms"))!, csvProvider, storage, null, failing);
    return (await records.getDocumentDetail(A, doc.id))!.terms.find(t => t.type === "delivery_fee")!;
  };
  const t = await processRun();
  assert.ok(t);
  const pending = await retrieveEvidence(getDb(), { workspaceId: A, documentId: doc.id, question: "shipping", embedder: failing });
  assert.equal(pending.approved.length, 0);
  assert.equal(pending.unreviewed[0].id, t.id);
  assert.ok(pending.passages[0].ranks.lexical);
  assert.ok(assembleContext(pending).insufficientEvidence);
  const { resolveCitation, termRevision } = await import("./retrieval/citations.ts");
  const { buildContext } = await import("./retrieval/context.ts");
  const { runCopilotTool } = await import("./retrieval/registry.ts");
  const { randomUUID } = await import("node:crypto");
  const source = { kind: "passage", id: pending.passages[0].id, versionId: t.documentVersionId };
  const provisional = { kind: "term", id: t.id, versionId: t.documentVersionId, revision: termRevision(t) };
  const events: unknown[] = [];
  const session = { workspaceId: A, userId: "test" };
  const scope = { workspaceId: A, documentId: doc.id };
  const correlationId = randomUUID();
  const telemetry = { correlationId, record: (event: unknown) => events.push(event) };
  const confidential = "private-query-fingerprint";
  const retrieved = await runCopilotTool(session, "searchSupplierDocuments", { documentId: doc.id, question: "shipping " + confidential }, telemetry);
  assert.equal(retrieved.ok, true);
  assert.match(JSON.stringify(events), new RegExp(correlationId));
  assert.doesNotMatch(JSON.stringify(events), new RegExp(confidential));
  for (const hostile of [{ workspaceId: B }, { allowHistorical: true }, { limit: 1000000 }, { validOn: "2026-02-31" },
    { supplierId: "' OR 1=1" }, { question: "x".repeat(3000) }]) {
    const rejected = await runCopilotTool(session, "searchSupplierDocuments", { question: "shipping", ...hostile }, telemetry);
    assert.equal(rejected.ok, false);
  }
  assert.equal((await resolveCitation(getDb(), scope, { source })).valid, true);
  assert.equal((await resolveCitation(getDb(), scope, { source: provisional, quote: t.source.excerpt })).valid, true);
  assert.equal((await resolveCitation(getDb(), scope, { source, quote: "invented supplier statement" })).valid, false);
  assert.equal((await resolveCitation(getDb(), scope, { source: { ...source, id: randomUUID() } })).valid, false);
  assert.equal((await resolveCitation(getDb(), scope, { source: { ...source, versionId: randomUUID() } })).valid, false);
  assert.equal((await resolveCitation(getDb(), { workspaceId: B }, { source })).valid, false);
  const input = { runId: t.runId, key: t.key, basis: t.basis, action: "approve" };
  const decide = (patch = {}, workspace = A) => reviewTerm(workspace, "tester", doc.id, { ...input, ...patch });
  await assert.rejects(decide({}, B), { status: 404 });
  await assert.rejects(decide({ basis: "0".repeat(64) }), { status: 409 });
  await assert.rejects(decide({ action: "correct", note: "reason", value: {} }), { status: 400 });
  for (const action of ["reject", "correct"]) await assert.rejects(decide({ action, value: t.proposed, note: " " }), { status: 400 });
  await decide({ action: "correct", value: { ...t.proposed, validity: { from: "2026-01-01", until: "2026-02-01" } }, note: "checked" });
  const corrected = { workspaceId: A, documentId: doc.id, projectId: project.id, supplierId: doc.supplierId, documentVersionId: t.documentVersionId,
    question: "shipping", termType: t.type, reviewStatus: "corrected" as const, kind: "text" as const };
  assert.equal((await searchChunks(getDb(), { ...corrected, validOn: "2026-02-01" })).length, 1);
  assert.deepEqual(await searchChunks(getDb(), { ...corrected, validOn: "2026-02-02" }), []);
  assert.deepEqual(await searchChunks(getDb(), { ...corrected, supplierId: B }), []);
  assert.deepEqual(await searchChunks(getDb(), { ...corrected, projectId: B }), []);
  assert.deepEqual(await searchChunks(getDb(), { ...corrected, documentVersionId: B }), []);
  assert.deepEqual(await searchChunks(getDb(), { ...corrected, kind: "table" }), []);
  await decide({ action: "reopen" });
  await decide();
  assert.ok((await indexChunkEmbeddings(getDb(), embedder, A, { batch: 1 })).embedded);
  assert.equal((await indexChunkEmbeddings(getDb(), embedder, A)).embedded, 0);
  assert.equal((await chunkIndexStatus(getDb(), A, embedder.key)).missing, 0);
  const query = { workspaceId: A, documentId: doc.id, question: "shipping", embedder };
  const evidence = await retrieveEvidence(getDb(), { ...query, reviewStatus: "approved", validOn: "2026-12-13" });
  assert.equal(evidence.approved[0].id, t.id);
  assert.ok(evidence.passages[0].ranks.semantic);
  assert.ok(assembleContext(evidence).text.includes(t.id));
  assert.equal(assembleContext(evidence, 3).text, "");
  assert.equal((await resolveCitation(getDb(), scope, { source: provisional })).valid, false, "review invalidates provisional citation");
  const other = { ...evidence.approved[0], id: randomUUID() };
  const combined = { ...evidence, approved: [...evidence.approved, other], conflicts: [[t.id, other.id]] };
  const fullContext = buildContext(combined, { contextLimit: 16000, reservedTokens: 2000, evidenceTokens: 5000 });
  assert.deepEqual(fullContext.entries[0].sources.map((ref) => ref.id), [t.id, other.id]);
  const tooSmall = buildContext(combined, { contextLimit: 100, reservedTokens: 20, evidenceTokens: 5000 });
  assert.ok(tooSmall.metrics.truncationReasons.includes("conflict_exceeds_budget"));
  assert.equal(tooSmall.potentialConflicts.length, 1);
  const duplicate = assembleContext({ ...evidence, passages: [...evidence.passages, ...evidence.passages] });
  assert.equal(duplicate.text, assembleContext(evidence).text);
  const conflict = assembleContext({ ...evidence, missing: [], conflicts: [[t.id, "other"]] });
  assert.ok(conflict.insufficientEvidence);
  assert.ok(conflict.text.includes("CONFLICT"));
  assert.deepEqual(await searchChunks(getDb(), { ...query, workspaceId: B }), []);
  assert.deepEqual(await searchChunks(getDb(), { ...query, reviewStatus: "rejected" }), []);
  assert.ok((await searchChunks(getDb(), { ...query, question: "ELM-3068" }))[0].ranks.identifier);
  const req = await createRequest(A, "tester", { projectId: project.id, name: "Test" });
  const snapshot = (await getRequest(A, req.id))!;
  const { projectSources, syncCatalog } = await import("./matching/service.ts");
  await syncCatalog(getDb(), A, (await projectSources(getDb(), A, project.id)).lines);
  const [product] = await getDb().select().from(schema.supplierProducts).where(sql`supplier_id = ${doc.supplierId}`);
  snapshot.current.payload.lines.push({ productId: product.productId!, id: "1", description: product.description, quantity: "1", unit: "ks", requiredBy: null, specifications: [], currentSupplierId: null });
  const compare = async () => (await buildEngineInput(getDb(), A, snapshot, "2026-12-13")).input.offers;
  assert.ok((await compare())[0].commercialTerms?.facts.some(f => f.termId === t.id && f.status === "approved"));
  await records.reprocessDocument(A, doc.id);
  const next = await processRun();
  assert.equal(next.status, "approved");
  assert.deepEqual((await searchChunks(getDb(), query)).map(p => p.runId).filter(id => id !== next.runId), []);
  assert.equal((await resolveCitation(getDb(), scope, { source })).valid, false, "old extraction run is unavailable");
  await assert.rejects(decide(), { status: 409 });
  // Simulate a changed extractor basis for the same stable key.
  await getDb().execute(sql`update commercial_terms set basis = repeat('a',64) where id = ${next.id}`);
  const detail = await records.getDocumentDetail(A, doc.id);
  assert.equal(detail?.terms.find(x => x.id === next.id)?.status, "changed");
  assert.equal(detail?.termHistory.length, 3);
  const newPassage = (await searchChunks(getDb(), query))[0];
  await records.deleteDocument(A, doc.id);
  assert.equal((await resolveCitation(getDb(), scope, { source: { ...source, id: newPassage.id } })).valid, false);
  assert.deepEqual(await searchChunks(getDb(), query), []);
  assert.equal(await records.getDocumentDetail(A, doc.id), null);
  assert.equal(await records.getDocumentFile(A, doc.id, storage), null);
  assert.deepEqual(await compare(), []);
  await upload(A, project.id, "terms.csv", bytes, "Terms supplier");
});
