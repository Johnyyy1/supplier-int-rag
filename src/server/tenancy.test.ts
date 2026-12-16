// Database-enforced tenant isolation (migration 0010, docs/tenancy.md), tested
// as the restricted application role — not as the superuser the other tests
// use, which bypasses row-level security. Creates the login role si_app_test
// (member of si_app) on the test server. Set TEST_DATABASE_URL to a disposable,
// migrated database; skipped otherwise.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { sql } from "drizzle-orm";
import postgres from "postgres";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
if (url) await (await import("./db/disposable.ts")).assertDisposable(url);
const APP_PASSWORD = "si-app-test-only-not-secret";
const appUrl = url ? Object.assign(new URL(url), { username: "si_app_test", password: APP_PASSWORD }).toString() : "";
if (url) {
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'si_app_test') THEN CREATE ROLE si_app_test LOGIN NOBYPASSRLS PASSWORD '${APP_PASSWORD}' IN ROLE si_app; END IF; END $$`);
  await admin.end();
  process.env.DATABASE_URL = appUrl;
  process.env.DATABASE_POOL_SIZE = "2"; // small on purpose: connections are reused between workspaces
}

const { getDb, closeDb, runAsTenant, pgCode } = await import("./db/client.ts");
const records = await import("./records.ts");
const { reviewDocument } = await import("./review.ts");
const comparisons = await import("./procurement/comparisons.ts");
const requests = await import("./procurement/requests.ts");
const conv = await import("./copilot/conversations.ts");
const { resolveCitation } = await import("./retrieval/citations.ts");
const { seedCopilotWorkspace } = await import("../../eval/copilot/seed.ts");

const A = "00000000-0000-4000-8000-0000000000e1";
const B = "00000000-0000-4000-8000-0000000000e2";
let admin: postgres.Sql;
let seed: Awaited<ReturnType<typeof seedCopilotWorkspace>>;
const count = async (table: string) => (await getDb().execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${table}`)))[0].n;
const code = (error: unknown) => pgCode(error) ?? (error as { cause?: { code?: string } }).cause?.code;

before(async () => {
  if (skip) return;
  admin = postgres(url!, { max: 1, onnotice: () => {} });
  await admin`truncate workspaces cascade`;
  await admin`insert into workspaces (id, name) values (${B}, 'B')`;
  await admin`insert into projects (workspace_id, name, base_currency) values (${B}, 'B project', 'CZK')`;
  // The whole synthetic Copilot workspace (uploads, matching, review, terms, comparisons) is written
  // through the restricted role inside A's scope: every write path runs under row-level security.
  seed = await runAsTenant(A, () => seedCopilotWorkspace(A, "A"));
});

after(async () => {
  if (skip) return;
  await closeDb();
  await admin.end();
});

test("the app role is not privileged", { skip }, async () => {
  const [role] = await getDb().execute<{ rolsuper: boolean; rolbypassrls: boolean }>(sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`);
  assert.deepEqual({ ...role }, { rolsuper: false, rolbypassrls: false });
});

test("production readiness refuses a database role that bypasses isolation; details need the ops token", { skip }, async () => {
  const { readiness } = await import("./ops.ts");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const prod = { NODE_ENV: "production", APP_ENV: "production", AUTH_MODE: "session", STORAGE_DRIVER: "s3", OPS_TOKEN: "t".repeat(32) };
  assert.deepEqual(await readiness({ env: prod }), { ready: true, problems: [] }, "the app role is fine, and nothing more is disclosed");
  const detailed = await readiness({ env: prod, authorization: `Bearer ${"t".repeat(32)}` });
  assert.ok((detailed as { queues?: { processing?: unknown } }).queues?.processing, "queue depths with the token");
  assert.equal("queues" in await readiness({ env: prod, authorization: `Bearer ${"x".repeat(32)}` }), false);
  assert.deepEqual((await readiness({ env: prod, db: drizzle(admin) as never })).problems, ["database_role_bypasses_isolation"]);
  assert.deepEqual((await readiness({ env: { ...prod, AUTH_MODE: "basic", STORAGE_DRIVER: "local" } })).problems, ["auth_config", "storage_driver"]);
});

test("without a tenant scope the app role sees no tenant rows and cannot write any", { skip }, async () => {
  assert.ok((await admin`select count(*)::int as n from projects`)[0].n >= 2, "rows exist");
  for (const table of ["projects", "documents", "document_versions", "extracted_line_items", "procurement_comparisons", "copilot_messages", "document_chunks"])
    assert.equal(await count(table), 0, `${table} is invisible without a scope`);
  await assert.rejects(getDb().execute(sql`insert into projects (workspace_id, name, base_currency) values (${A}, 'x', 'CZK')`), (e) => code(e) === "42501");
});

test("inside a scope only that workspace is visible and writable", { skip }, async () => {
  const projects = await runAsTenant(A, () => getDb().execute<{ workspace_id: string }>(sql`select workspace_id from projects`));
  assert.ok(projects.length >= 1);
  assert.ok(projects.every((p) => p.workspace_id === A));
  assert.equal(await runAsTenant(B, () => count("documents")), 0);
  await assert.rejects(runAsTenant(A, () => getDb().execute(sql`insert into projects (workspace_id, name, base_currency) values (${B}, 'x', 'CZK')`)), (e) => code(e) === "42501", "cannot insert into another workspace");
  // Moving a row to another workspace fails the policy's WITH CHECK.
  await assert.rejects(runAsTenant(A, () => getDb().execute(sql`update projects set workspace_id = ${B}`)), (e) => code(e) === "42501");
  // A cross-tenant join finds nothing on the other side.
  const joined = await runAsTenant(B, () => getDb().execute<{ n: number }>(sql`select count(*)::int as n from projects p join documents d on d.project_id = p.id`));
  assert.equal(joined[0].n, 0);
});

test("a pooled connection never carries a workspace into the next use", { skip }, async () => {
  for (let i = 0; i < 6; i++) {
    await runAsTenant(i % 2 ? A : B, () => count("projects"));
    await runAsTenant(A, () => getDb().transaction(async () => { throw new Error("rollback"); })).catch(() => {});
    const [{ setting }] = await getDb().execute<{ setting: string | null }>(sql`select nullif(current_setting('app.workspace_id', true), '') as setting`);
    assert.equal(setting, null, "no setting left on the connection");
    assert.equal(await count("projects"), 0);
  }
});

test("concurrent requests from two workspaces stay separate on shared connections", { skip }, async () => {
  const seen = await Promise.all(Array.from({ length: 40 }, (_, i) => {
    const workspace = i % 2 ? A : B;
    return runAsTenant(workspace, async () => {
      const db = getDb();
      // Standalone statement, repeatable-read snapshot and nested savepoint: all three carry the scope.
      const plain = await db.execute<{ w: string }>(sql`select workspace_id as w from projects`);
      const snapshot = await db.transaction((tx) => tx.execute<{ w: string }>(sql`select workspace_id as w from projects`), { isolationLevel: "repeatable read", accessMode: "read only" });
      const nested = await db.transaction((tx) => tx.transaction((sp) => sp.execute<{ w: string }>(sql`select workspace_id as w from projects`)));
      return { workspace, rows: [...plain, ...snapshot, ...nested].map((r) => r.w) };
    });
  }));
  for (const { workspace, rows } of seen) {
    assert.ok(rows.length > 0);
    assert.ok(rows.every((w) => w === workspace), "only the request's own workspace");
  }
});

test("a scope cannot switch workspace in the middle", { skip }, async () => {
  await assert.rejects(runAsTenant(A, () => runAsTenant(B, () => count("projects"))), /cannot change/);
});

test("audit records are insert-only and references cannot cross workspaces, even for the owner", { skip }, async () => {
  for (const table of ["review_events", "commercial_term_events", "procurement_comparisons", "procurement_request_versions", "offer_terms"])
    await assert.rejects(runAsTenant(A, () => getDb().execute(sql.raw(`update ${table} set workspace_id = workspace_id`))), (e) => code(e) === "42501", `${table} is not updatable`);
  const [project] = await admin`select id from projects where workspace_id = ${B}`;
  const [doc] = await admin`select supplier_id from documents where workspace_id = ${A} limit 1`;
  // The superuser bypasses row-level security; the composite tenant key still refuses the reference.
  await assert.rejects(admin`insert into documents (workspace_id, project_id, supplier_id, filename, format) values (${A}, ${project.id}, ${doc.supplier_id}, 'x.csv', 'csv')`, (e) => (e as { code?: string }).code === "23503");
});

test("workers claim across workspaces only through id-returning functions", { skip }, async () => {
  await admin`update processing_jobs set status = 'succeeded' where status = 'queued'`;
  const [{ id: versionId }] = await admin`select v.id from document_versions v where v.workspace_id = ${A} limit 1`;
  await admin`insert into processing_jobs (workspace_id, document_version_id) values (${A}, ${versionId})`;
  assert.equal(await count("processing_jobs"), 0, "the queue itself stays invisible");
  const [claimed] = await getDb().execute<{ id: string; workspace_id: string }>(sql`select * from app_claim_processing_job('tenancy-test')`);
  assert.equal(claimed.workspace_id, A);
  const [stats] = await getDb().execute<{ s: { processing: { running: number } } }>(sql`select app_queue_stats() as s`);
  assert.ok(stats.s.processing.running >= 1);
  await admin`update processing_jobs set status = 'succeeded' where id = ${claimed.id}`;
});

test("foreign identifiers answer exactly like missing ones at the application layer", { skip }, async () => {
  const missing = randomUUID();
  const doc = seed.documents.elmat;
  const bob = { workspaceId: B, userId: "bob" };
  const conversation = await runAsTenant(A, () => conv.createConversation({ workspaceId: A, userId: "alice" }, { comparisonId: seed.comparisons.current }));
  await runAsTenant(B, async () => {
    for (const id of [doc.documentId, missing]) {
      assert.equal(await records.getDocumentDetail(B, id), null);
      assert.equal(await records.getDocumentFile(B, id), null);
      await assert.rejects(reviewDocument(B, "bob", id, { runId: doc.runId, revision: 0, target: "r2", action: "approve", field: "description" }), { status: 404 });
      await assert.rejects(records.reprocessDocument(B, id), { status: 404 });
      await assert.rejects(records.deleteDocument(B, id), { status: 404 });
    }
    for (const id of [seed.comparisons.current, missing]) assert.equal(await comparisons.getComparison(B, id), null);
    for (const id of [seed.requestId, missing]) assert.equal(await requests.getRequest(B, id), null);
    for (const id of [conversation.id, missing]) await assert.rejects(conv.getConversation(bob, id), { status: 404 });
    await assert.rejects(conv.createConversation(bob, { comparisonId: seed.comparisons.current }), { status: 404 });
    await assert.rejects(conv.createConversation(bob, { documentId: doc.documentId }), { status: 404 });
    assert.deepEqual(await records.listDocuments(B), []);
    // Citation enumeration: a valid citation of A's document does not resolve in B, with or without B's filter.
    const citation = { source: { kind: "document", documentId: doc.documentId, versionId: doc.versionId, runId: doc.runId, chunkId: randomUUID() } };
    assert.equal((await resolveCitation(getDb(), { workspaceId: B }, citation)).valid, false);
    assert.equal((await resolveCitation(getDb(), { workspaceId: A }, citation)).valid, false, "RLS hides A's rows inside B's scope even if the filter names A");
  });
  // The same reads in A succeed, so the refusals above are isolation, not broken data.
  await runAsTenant(A, async () => {
    assert.ok(await records.getDocumentDetail(A, doc.documentId));
    assert.ok(await comparisons.getComparison(A, seed.comparisons.current));
    assert.ok(await conv.getConversation({ workspaceId: A, userId: "alice" }, conversation.id));
  });
});

test("an application filter naming another workspace is still refused by the database", { skip }, async () => {
  // Defense in depth: a bug that passed A's id while serving B's request finds nothing.
  const leaked = await runAsTenant(B, () => records.getDocumentDetail(A, seed.documents.elmat.documentId));
  assert.equal(leaked, null);
  assert.deepEqual(await runAsTenant(B, () => records.listDocuments(A)), []);
});

test("background processing: a claimed job is processed inside its workspace under row-level security", { skip }, async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const jobs = await import("./jobs.ts");
  const { runJob } = await import("./worker.ts");
  const { localStorage } = await import("./storage.ts");
  const dir = await mkdtemp(path.join(tmpdir(), "si-tenancy-"));
  try {
    const storage = localStorage(dir);
    await admin`update processing_jobs set status = 'succeeded' where status in ('queued', 'running')`;
    const bytes = new Uint8Array(readFileSync(new URL("../../eval/fixtures/elmat-katalog.csv", import.meta.url)));
    const doc = await runAsTenant(A, async () => {
      const project = await records.createProject(A, { name: "Worker", baseCurrency: "CZK" });
      return records.createUpload(A, { projectId: project.id, supplierName: "ELMAT", filename: "w.csv", bytes }, storage);
    });
    const job = await jobs.claimJob("tenancy-worker"); // outside any scope, like the worker loop
    assert.equal(job?.workspaceId, A);
    const provider = { name: "test", model: "fixed", async generate() { return { supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: "r1c6", payment_terms: null, delivery_terms: null } as never; } };
    await runJob(job!, provider, storage);
    const detail = await runAsTenant(A, () => records.getDocumentDetail(A, doc.id));
    assert.equal(detail?.items.length, 7);
    assert.equal(await runAsTenant(B, () => records.getDocumentDetail(B, doc.id)), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
