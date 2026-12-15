import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { assertDisposable } from "../../src/server/db/disposable.ts";
import { getDb, closeDb, schema } from "../../src/server/db/client.ts";
import { backfill } from "../../src/server/documents/backfill.ts";
import { embedderFromEnv } from "../../src/server/ai/embeddings.ts";
import { indexChunkEmbeddings, searchChunks } from "../../src/server/retrieval/documents.ts";

const url = process.env.EVAL_DATABASE_URL;
if (!url || new URL(url).pathname !== "/si_eval") throw Error("EVAL_DATABASE_URL must point to si_eval");
await assertDisposable(url);
process.env.DATABASE_URL = url;
const db = getDb();
const corpus: { documents: string[]; queries: [string, number[]][] } = JSON.parse(
  readFileSync(new URL("corpus.json", import.meta.url), "utf8"),
);
const local = process.argv.includes("--ollama");
if (local && process.env.CI) throw Error("Local embedding evaluation only");
const embedder = local
  ? embedderFromEnv({
      AI_EMBEDDINGS_PROVIDER: "ollama",
      AI_EMBEDDINGS_MODEL: "qwen3-embedding:0.6b",
      AI_EMBEDDINGS_DIMENSIONS: "1024",
    })
  : null;
const current = new Map<string, number>();
async function seed(workspaceId: string, documents: string[]) {
  const [project] = await db.insert(schema.projects).values({ workspaceId, name: "Eval", baseCurrency: "CZK" }).returning();
  const [supplier] = await db
    .insert(schema.suppliers)
    .values({ workspaceId, name: "Test", normalizedName: "test" })
    .returning();
  for (const [i, text] of documents.entries()) {
    const [d] = await db
      .insert(schema.documents)
      .values({ workspaceId, projectId: project.id, supplierId: supplier.id, filename: i + ".csv", format: "csv" })
      .returning();
    for (const version of i === 0 ? [1, 2] : [1]) {
      const [v] = await db
        .insert(schema.documentVersions)
        .values({
          workspaceId,
          documentId: d.id,
          version,
          storageKey: d.id,
          sizeBytes: text.length,
          sha256: d.id,
          contentType: "text/csv",
          status: "completed",
        })
        .returning();
      for (const stale of i === 0 && version === 2 ? [true, false] : [false]) {
        const [job] = await db
          .insert(schema.processingJobs)
          .values({ workspaceId, documentVersionId: v.id, status: "succeeded" })
          .returning();
        const body = i === 0 && (version === 1 || stale) ? "obsolete LTN16B1." : text;
        const [run] = await db
          .insert(schema.extractionRuns)
          .values({
            workspaceId,
            documentVersionId: v.id,
            jobId: job.id,
            status: "completed",
            parser: "eval",
            parserVersion: "1",
            startedAt: new Date(),
            parsed: {
              format: "csv",
              parser: "eval",
              parserVersion: "1",
              stats: { characters: body.length },
              warnings: [],
              rows: [
                {
                  id: "r1",
                  section: "CSV",
                  cells: [{ id: "r1c1", text: body, locator: { kind: "csv", row: 1, column: "1" } }],
                },
              ],
            },
          })
          .returning();
        await db.update(schema.documentVersions).set({ currentRunId: run.id }).where(eq(schema.documentVersions.id, v.id));
        if (!stale && (i !== 0 || version === 2)) current.set(run.id, i);
      }
    }
  }
}
try {
  await db.execute(sql`truncate workspaces cascade`);
  const [a, b] = await db
    .insert(schema.workspaces)
    .values([{ name: "A" }, { name: "B" }])
    .returning();
  await seed(b.id, ["private LTN16B1."]);
  current.clear();
  await seed(a.id, corpus.documents);
  await backfill();
  assert.equal((await backfill()).filled, 0);
  if (embedder) await indexChunkEmbeddings(db, embedder, a.id);
  for (const mode of ["lexical", "semantic", "hybrid"] as const) {
    if (mode !== "lexical" && !embedder) continue;
    const k = 3;
    const search = (question: string, limit = k) => searchChunks(db, { workspaceId: a.id, question, mode, limit, embedder });
    const probe = await search("private obsolete LTN16B1", 100);
    assert.ok(probe.length && probe.every((p) => current.has(p.runId)), "workspace, run and version isolation");
    if (mode !== "semantic") assert.equal(current.get(probe[0].runId), 2);
    const scores: Record<"recall" | "precision" | "mrr" | "ndcg" | "ms", number>[] = [];
    for (const [question, gold] of corpus.queries) {
      const start = performance.now();
      const hits = await search(question);
      const ms = performance.now() - start;
      assert.ok(hits.every((p) => current.has(p.runId)));
      const ranks = hits.flatMap((p, i) => (gold.includes(current.get(p.runId)!) ? [i + 1] : []));
      if (process.argv.includes("--details")) console.log(JSON.stringify({ mode, question, gold, hits: hits.map((p) => current.get(p.runId)) }));
      const dcg = (rs: number[]) => rs.reduce((s, r) => s + 1 / Math.log2(r + 1), 0);
      scores.push({
        recall: ranks.length / gold.length,
        precision: ranks.length / k,
        mrr: ranks.length ? 1 / ranks[0] : 0,
        ndcg: dcg(ranks) / dcg(gold.slice(0, k).map((_, i) => i + 1)),
        ms,
      });
    }
    const mean = (key: keyof (typeof scores)[number]) =>
      Number((scores.reduce((s, x) => s + x[key], 0) / scores.length).toFixed(4));
    console.log({
      mode,
      k,
      queries: scores.length,
      recall: mean("recall"),
      precision: mean("precision"),
      mrr: mean("mrr"),
      ndcg: mean("ndcg"),
      meanMs: mean("ms"),
      isolation: true,
      staleExcluded: true,
    });
    if (mode === "lexical") assert.ok(mean("recall") >= 0.5 && mean("mrr") >= 0.5);
  }
} finally {
  await closeDb();
}
