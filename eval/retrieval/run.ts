import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { assertDisposable } from "../../src/server/db/disposable.ts";
import { getDb, closeDb, schema } from "../../src/server/db/client.ts";
import { backfill } from "../../src/server/documents/backfill.ts";
import { seed } from "./seed.ts";
import { fold } from "../../src/server/documents/representation.ts";
import { embedderFromEnv } from "../../src/server/ai/embeddings.ts";
import { indexChunkEmbeddings, searchChunks, visibleChunks } from "../../src/server/retrieval/documents.ts";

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


try {
  await db.execute(sql`truncate workspaces cascade`);
  const [a, b] = await db
    .insert(schema.workspaces)
    .values([{ name: "A" }, { name: "B" }])
    .returning();
  await seed(db, b.id, ["private LTN16B1."]);
  const { current } = await seed(db, a.id, corpus.documents);
  await backfill();
  assert.equal((await backfill()).filled, 0);
  if (embedder) await indexChunkEmbeddings(db, embedder, a.id);
  for (const mode of ["lexical", "semantic", "hybrid", "trigram"] as const) {
    if (mode === "trigram" && !process.argv.includes("--trigram")) continue;
    if ((mode === "semantic" || mode === "hybrid") && !embedder) continue;
    const k = 3;
    const search = (question: string, limit = k) => mode === "trigram"
      ? db.execute<{ runId: string }>(sql`select c.run_id "runId" from ${visibleChunks({ workspaceId: a.id })}
         where strict_word_similarity(${fold(question)}, c.normalized) > 0.15
         order by strict_word_similarity(${fold(question)}, c.normalized) desc, c.id limit ${limit}`)
      : searchChunks(db, { workspaceId: a.id, question, mode, limit, embedder, lexicalPolicy: process.argv.includes("--baseline") ? "baseline" : "domain" });
    const probe = await search("private obsolete LTN16B1", 100);
    assert.ok((mode === "trigram" || probe.length) && probe.every((p) => current.has(p.runId)), "workspace, run and version isolation");
    if (mode === "lexical" || mode === "hybrid") assert.equal(current.get(probe[0].runId), 2);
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
