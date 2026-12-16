// Document versions and review: regression tests for the M4 finding that
// reviewDocument refused valid reviews (409) once a document had a second
// version. Real pipeline (upload → worker → review), real PostgreSQL.
// Set TEST_DATABASE_URL to a migrated, disposable database; skipped otherwise.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
const { reviewDocument } = await import("./review.ts");
const { localStorage, storageKey } = await import("./storage.ts");
import type { ModelClient } from "./ai/client.ts";

const W = "00000000-0000-4000-8000-0000000000c1";
const csv = new Uint8Array(readFileSync(new URL("../../eval/fixtures/elmat-katalog.csv", import.meta.url)));
/** Same file with the description of row 2 changed: evidence for that field differs. */
const changed = new Uint8Array(Buffer.from(Buffer.from(csv).toString("latin1").replace("buben 500 m", "buben 100 m"), "latin1"));
let dir: string;
let storage: ReturnType<typeof localStorage>;

/** Offer header only; the CSV table mapper extracts the items. */
const provider: ModelClient = {
  name: "test", model: "fixed-citations",
  async generate() {
    return { supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: "r1c6", payment_terms: null, delivery_terms: null } as never;
  },
};

async function work() {
  const job = await jobs.claimJob("versions-test");
  assert.ok(job, "a job was queued");
  await runJob(job, provider, storage);
}

/** What uploading a revised offer to an existing document does: a new version, queued, processed. */
async function addVersion(documentId: string, bytes: Uint8Array) {
  const db = getDb();
  const [{ n }] = await db.execute<{ n: number }>(sql`select max(version)::int n from document_versions where document_id = ${documentId}`);
  const id = randomUUID();
  const key = storageKey(W, documentId, id);
  await storage.put(key, bytes);
  await db.insert(schema.documentVersions).values({
    id, workspaceId: W, documentId, version: n + 1, storageKey: key, sizeBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "text/csv", status: "queued", queuedAt: new Date(),
  });
  await db.insert(schema.processingJobs).values({ workspaceId: W, documentVersionId: id });
  await work();
  return id;
}

const field = (detail: Awaited<ReturnType<typeof records.getDocumentDetail>>, target: string, name: string) =>
  detail!.reviewed.find((r) => r.target === target)!.fields[name];
const approve = (documentId: string, runId: string, revision: number, target = "r2", name = "description") =>
  reviewDocument(W, "reviewer", documentId, { runId, revision, target, action: "approve", field: name });

let documentId: string;

before(async () => {
  if (skip) return;
  dir = await mkdtemp(path.join(tmpdir(), "si-versions-"));
  storage = localStorage(dir);
  await getDb().execute(sql`truncate workspaces cascade`);
  await getDb().insert(schema.workspaces).values({ id: W, name: "Versions" });
  const project = await records.createProject(W, { name: "Verze", baseCurrency: "CZK" });
  documentId = (await records.createUpload(W, { projectId: project.id, supplierName: "ELMAT", filename: "katalog.csv", bytes: csv }, storage)).id;
  await work();
});

after(async () => {
  if (skip) return;
  await closeDb();
  await rm(dir, { recursive: true, force: true });
});

test("initial review of a single-version document", { skip }, async () => {
  const detail = await records.getDocumentDetail(W, documentId);
  assert.equal(detail!.version.version, 1);
  assert.deepEqual(await approve(documentId, detail!.version.currentRunId!, 0), { revision: 1 });
  assert.equal(field(await records.getDocumentDetail(W, documentId), "r2", "description").approved, true);
});

test("review after a second version reviews the latest version, every time", { skip }, async () => {
  const v1 = (await records.getDocumentDetail(W, documentId))!;
  const v2Id = await addVersion(documentId, changed);
  const v2 = (await records.getDocumentDetail(W, documentId))!;
  assert.equal(v2.version.id, v2Id);
  assert.equal(v2.version.version, 2);
  assert.notEqual(v2.version.currentRunId, v1.version.currentRunId);
  // Decisions belong to one version (src/lib/review.ts): version 2 starts without approvals.
  assert.equal(v2.reviewRevision, 0);
  assert.equal(field(v2, "r2", "description").approved, false);
  assert.equal(field(v2, "r2", "description").state, "proposal");
  // Before the fix the lock picked an arbitrary version row; repeat so a lucky order cannot pass.
  let revision = v2.reviewRevision;
  for (const name of ["description", "manufacturer", "mpn"]) {
    ({ revision } = await approve(documentId, v2.version.currentRunId!, revision, "r2", name));
  }
  const after = (await records.getDocumentDetail(W, documentId))!;
  assert.equal(after.reviewRevision, revision);
  assert.equal(field(after, "r2", "description").approved, true);
  const events = await getDb().select().from(schema.reviewEvents).where(sql`${schema.reviewEvents.documentVersionId} = ${v2Id}`);
  assert.equal(events.length, 3, "decisions are recorded against the latest version");
  // A client still showing version 1 is refused, not silently applied to version 2.
  await assert.rejects(approve(documentId, v1.version.currentRunId!, after.reviewRevision), { status: 409 });
});

test("historical versions keep their runs, items and review decisions", { skip }, async () => {
  const [v1] = await getDb().select().from(schema.documentVersions).where(sql`${schema.documentVersions.documentId} = ${documentId} and version = 1`);
  const overlay = (await records.reviewOverlay(getDb(), W, [{ versionId: v1.id, runId: v1.currentRunId }])).get(v1.id)!;
  assert.equal(overlay.revision, 1, "the v1 decision stays with v1");
  assert.equal(overlay.records.find((r) => r.target === "r2")!.fields.description.approved, true);
  assert.equal(overlay.items.length, 7);
  // Another workspace cannot read the historical version either.
  assert.equal((await records.reviewOverlay(getDb(), "00000000-0000-4000-8000-0000000000c2", [{ versionId: v1.id, runId: v1.currentRunId }])).get(v1.id)?.revision ?? 0, 0);
  // Downloads serve the latest version's original.
  const file = await records.getDocumentFile(W, documentId, storage);
  assert.deepEqual(file!.bytes, changed);
});

test("reprocessing blocks review while queued, then carries decisions over unchanged evidence", { skip }, async () => {
  const before = (await records.getDocumentDetail(W, documentId))!;
  await records.reprocessDocument(W, documentId);
  await assert.rejects(approve(documentId, before.version.currentRunId!, before.reviewRevision, "r3"), { status: 409 }, "no review while the version is queued");
  await work();
  const after = (await records.getDocumentDetail(W, documentId))!;
  assert.notEqual(after.version.currentRunId, before.version.currentRunId, "a new run is current");
  assert.equal(after.runs.length, 2);
  const description = field(after, "r2", "description");
  assert.equal(description.approved, true, "same cell, same value: the decision carries over");
  assert.equal(description.carried, true);
  // The previous run id is stale now.
  await assert.rejects(approve(documentId, before.version.currentRunId!, after.reviewRevision, "r3"), { status: 409 });
});

test("a new version invalidates the previous version's decisions for review; the old version keeps them", { skip }, async () => {
  const current = (await records.getDocumentDetail(W, documentId))!;
  assert.equal(field(current, "r2", "description").approved, true);
  assert.equal(field(current, "r2", "mpn").approved, true);
  const v2Id = current.version.id;
  await addVersion(documentId, csv);
  const v3 = (await records.getDocumentDetail(W, documentId))!;
  assert.equal(v3.version.version, 3);
  for (const name of ["description", "mpn"]) assert.equal(field(v3, "r2", name).approved, false, `${name} needs a new decision`);
  // Reviewing v3 does not touch v2's record of decisions.
  await approve(documentId, v3.version.currentRunId!, 0, "r2", "mpn");
  const [v2] = await getDb().select().from(schema.documentVersions).where(sql`${schema.documentVersions.id} = ${v2Id}`);
  const kept = (await records.reviewOverlay(getDb(), W, [{ versionId: v2.id, runId: v2.currentRunId }])).get(v2.id)!;
  assert.equal(kept.records.find((r) => r.target === "r2")!.fields.description.approved, true);
});

test("concurrent reviews of the same revision: exactly one wins, the other gets 409", { skip }, async () => {
  const detail = (await records.getDocumentDetail(W, documentId))!;
  const runId = detail.version.currentRunId!;
  const results = await Promise.allSettled([
    approve(documentId, runId, detail.reviewRevision, "r3", "description"),
    approve(documentId, runId, detail.reviewRevision, "r4", "description"),
    approve(documentId, runId, detail.reviewRevision, "r5", "description"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  for (const r of results.filter((x) => x.status === "rejected")) assert.equal((r as PromiseRejectedResult).reason.status, 409);
  const after = (await records.getDocumentDetail(W, documentId))!;
  assert.equal(after.reviewRevision, detail.reviewRevision + 1, "no lost or duplicated decision");
});
