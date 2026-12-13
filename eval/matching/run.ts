// Matching evaluation on the labelled synthetic dataset (eval/matching/*.json).
// Runs the real matching service (sync → index → retrieve → classify → commit)
// on a disposable database, once per configuration, and scores the final state.
//
//   EVAL_DATABASE_URL=postgres://…/si_eval node eval/matching/run.ts [dev|heldout] [--out file]
//
// The database is TRUNCATED. The semantic configuration runs only when
// AI_EMBEDDINGS_* points at a local provider (no paid calls); otherwise it is
// reported as skipped, never substituted.
import { readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, platform } from "node:os";

const url = process.env.EVAL_DATABASE_URL;
if (!url) throw new Error("Set EVAL_DATABASE_URL to a disposable, migrated database (it is truncated).");
process.env.DATABASE_URL = url;
await (await import("../../src/server/db/disposable.ts")).assertDisposable(url);

const { sql } = await import("drizzle-orm");
const { getDb, closeDb } = await import("../../src/server/db/client.ts");
const schema = await import("../../src/server/db/schema.ts");
const records = await import("../../src/server/records.ts");
const q = await import("../../src/server/matching/jobs.ts");
const svc = await import("../../src/server/matching/service.ts");
const { embedderFromEnv } = await import("../../src/server/ai/embeddings.ts");
const { POLICY } = await import("../../src/lib/matching/engine.ts");

interface Item { id: string; group: string; supplier: string; description: string; manufacturer?: string; mpn?: string; ean?: string; packageSize?: string; packageUnit?: string }
const split = process.argv[2] ?? "dev";
const outIndex = process.argv.indexOf("--out");
const dataset = JSON.parse(readFileSync(new URL(`./${split}.json`, import.meta.url), "utf8")) as { items: Item[] };
const items = dataset.items;
const WS = "00000000-0000-4000-8000-0000000e0a11";
const db = getDb();

async function seed() {
  await db.execute(sql`truncate workspaces, projects, suppliers, documents, document_versions, processing_jobs, extraction_runs, extracted_offers, extracted_line_items, review_events, matching_runs, matching_events, products, supplier_products, match_candidates, match_decisions, product_embeddings cascade`);
  await db.insert(schema.workspaces).values({ id: WS, name: "eval" });
  const projectId = (await records.createProject(WS, { name: `matching-eval-${split}`, baseCurrency: "CZK" })).id;
  const ev = (value: string, cell: string) => ({ kind: "extracted" as const, original: value, value, cellId: cell, locator: { kind: "csv" as const, row: 1, column: 1 } as never });
  for (const supplierName of [...new Set(items.map((i) => i.supplier))]) {
    const rows = items.filter((i) => i.supplier === supplierName);
    const supplier = await records.findOrCreateSupplier(WS, `Supplier ${supplierName}`);
    const [doc] = await db.insert(schema.documents).values({ workspaceId: WS, projectId, supplierId: supplier.id, filename: `${supplierName}.csv`, format: "csv" }).returning();
    const [version] = await db.insert(schema.documentVersions).values({ workspaceId: WS, documentId: doc.id, version: 1, storageKey: `eval/${doc.id}`, sizeBytes: 1, sha256: doc.id, contentType: "text/csv", status: "completed" }).returning();
    const [job] = await db.insert(schema.processingJobs).values({ workspaceId: WS, documentVersionId: version.id, status: "succeeded" }).returning();
    const [run] = await db.insert(schema.extractionRuns).values({ workspaceId: WS, documentVersionId: version.id, jobId: job.id, status: "completed", parser: "eval", parserVersion: "1", startedAt: new Date() }).returning();
    const [offer] = await db.insert(schema.extractedOffers).values({ workspaceId: WS, runId: run.id, projectId, supplierId: supplier.id, documentVersionId: version.id, currency: "CZK", reviewStatus: "ok", evidence: { currency: ev("CZK", "r1c1") } }).returning();
    await db.insert(schema.extractedLineItems).values(rows.map((r, i) => {
      const fields: [string, string | undefined][] = [["description", r.description], ["manufacturer", r.manufacturer], ["mpn", r.mpn], ["ean", r.ean], ["package_size", r.packageSize]];
      return {
        workspaceId: WS, offerId: offer.id, position: i, sourceRowId: r.id, description: r.description, manufacturer: r.manufacturer ?? null, mpn: r.mpn ?? null, ean: r.ean ?? null,
        packageSize: r.packageSize ?? null, packageUnit: r.packageUnit ?? null, unitPrice: "10", priceBasisQuantity: "1", priceBasisUnit: "ks", currency: "CZK", reviewStatus: "ok" as const,
        evidence: Object.fromEntries(fields.filter(([, v]) => v).map(([k, v], j) => [k, ev(v!, `${r.id}c${j}`)])),
      };
    }));
    await db.update(schema.documentVersions).set({ currentRunId: run.id }).where(sql`id = ${version.id}`);
  }
  return projectId;
}

type Config = { name: string; channels: { identifier: boolean; lexical: boolean; semantic: boolean } };
async function evaluate(config: Config, embedder: ReturnType<typeof embedderFromEnv>) {
  const projectId = await seed();
  await q.enqueueMatching(db, WS, projectId);
  const runs: Record<string, unknown>[] = [];
  for (let run = await q.claimMatchingRun("eval"); run; run = await q.claimMatchingRun("eval")) {
    await svc.runMatchingJob(run, svc.matchingConfig(config.channels.semantic ? embedder : null, { channels: config.channels, batchSize: 1000 }));
    const [done] = await db.select().from(schema.matchingRuns).where(sql`id = ${run.id}`);
    if (done.result) runs.push(done.result);
  }
  // Final state: which line sits in which product, with which status and candidates.
  const rows = await db.execute<{ id: string; row: string; product: string; status: string }>(sql`
    select sp.id, (sp.source ->> 'sourceRowId') as row, sp.product_id as product, sp.match_status as status from supplier_products sp where sp.workspace_id = ${WS}`);
  const cands = await db.execute<{ sp: string; product: string; rank: number; verdict: string }>(sql`
    select supplier_product_id as sp, product_id as product, rank, verdict from match_candidates where workspace_id = ${WS}`);
  const byRow = new Map(rows.map((r) => [r.row, r]));
  const gold = new Map(items.map((i) => [i.id, i]));
  const membersOf = (product: string) => rows.filter((r) => r.product === product).map((r) => gold.get(r.row)!);
  if (rows.length !== items.length) throw new Error(`expected ${items.length} supplier products, got ${rows.length}`);

  // Pairwise identity over cross-supplier pairs: predicted = same canonical product.
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const falsePositives: string[] = [], falseNegatives: string[] = [];
  for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
    const x = items[a], y = items[b];
    if (x.supplier === y.supplier) continue;
    const same = x.group === y.group, linked = byRow.get(x.id)!.product === byRow.get(y.id)!.product;
    if (same && linked) tp++; else if (!same && linked) { fp++; falsePositives.push(`${x.id}~${y.id}`); } else if (same) { fn++; falseNegatives.push(`${x.id}~${y.id}`); } else tn++;
  }
  // Recall@K: a gold partner's product among the line's first K candidates (or already its product).
  const withPartner = items.filter((i) => items.some((o) => o.group === i.group && o.supplier !== i.supplier));
  const recallAt = (k: number) => withPartner.filter((i) => {
    const sp = byRow.get(i.id)!;
    const partnerIn = (product: string) => membersOf(product).some((m) => m.group === i.group && m.id !== i.id);
    return partnerIn(sp.product) || cands.some((c) => c.sp === sp.id && c.rank <= k && partnerIn(c.product));
  }).length / withPartner.length;
  // Why each missed pair was missed: retrieval never proposed the partner, the classifier rejected it, or it waits in review.
  const missedPairs = falseNegatives.map((pair) => {
    const [x, y] = pair.split("~").map((id) => byRow.get(id)!);
    const found = cands.filter((c) => (c.sp === x.id && c.product === y.product) || (c.sp === y.id && c.product === x.product));
    const cause = !found.length ? "not_retrieved" : found.every((c) => c.verdict === "incompatible") ? "classified_incompatible" : [x, y].some((r) => r.status === "pending") ? "pending_review" : "retrieved_not_linked";
    return { pair, cause, bestRank: found.length ? Math.min(...found.map((c) => c.rank)) : null, verdicts: [...new Set(found.map((c) => c.verdict))] };
  });
  const autoLinked = rows.filter((r) => r.status === "auto_linked");
  const wrongAuto = autoLinked.filter((r) => membersOf(r.product).some((m) => m.group !== gold.get(r.row)!.group));
  const totals = runs.reduce<{ totalMs: number; computeMs: number; indexMs: number }>((t, r) => ({
    totalMs: t.totalMs + Number(r.totalMs ?? 0), computeMs: t.computeMs + Number(r.computeMs ?? 0), indexMs: t.indexMs + Number((r.indexing as { ms?: number } | undefined)?.ms ?? 0),
  }), { totalMs: 0, computeMs: 0, indexMs: 0 });
  const ratio = (n: number, d: number) => (d ? Number((n / d).toFixed(3)) : null);
  return {
    config: config.name, channels: Object.entries(config.channels).filter(([, on]) => on).map(([c]) => c),
    embeddingModel: config.channels.semantic ? embedder?.key ?? null : null,
    lines: items.length, linesWithPartner: withPartner.length, pairs: { tp, fp, fn, tn },
    pairPrecision: ratio(tp, tp + fp), pairRecall: ratio(tp, tp + fn), falsePositiveRate: ratio(fp, fp + tn), falseNegativeRate: ratio(fn, fn + tp),
    recallAt1: ratio(recallAt(1) * withPartner.length, withPartner.length), recallAt5: ratio(recallAt(5) * withPartner.length, withPartner.length), recallAt10: ratio(recallAt(10) * withPartner.length, withPartner.length),
    autoLinked: autoLinked.length, autoLinkPrecision: ratio(autoLinked.length - wrongAuto.length, autoLinked.length),
    humanReviewRate: ratio(rows.filter((r) => r.status === "pending").length, rows.length),
    statuses: Object.fromEntries(["auto_linked", "pending", "distinct", "unmatched"].map((s) => [s, rows.filter((r) => r.status === s).length])),
    latency: { matchingMsPerLine: ratio(totals.totalMs, items.length), computeMsPerLine: ratio(totals.computeMs, items.length), indexingMsPerLine: ratio(totals.indexMs, items.length) },
    // Denominators. Recall@K is per line: lines with at least one cross-supplier gold partner; a hit means the partner's
    // product is the line's own product or among its first K candidates, whatever the verdict. It measures retrieval,
    // not decisions: a retrieved partner the classifier rejects still counts. Pair metrics count cross-supplier pairs.
    denominators: { recallAtK: withPartner.length, crossSupplierPairs: tp + fp + fn + tn, goldPairs: tp + fn, autoLinked: autoLinked.length, reviewRate: rows.length },
    falsePositives, falseNegatives, missedPairs,
    pending: rows.filter((r) => r.status === "pending").map((r) => r.row).sort(),
  };
}

const embedder = embedderFromEnv();
const configs: Config[] = [
  { name: "deterministic", channels: { identifier: true, lexical: false, semantic: false } },
  { name: "+lexical", channels: { identifier: true, lexical: true, semantic: false } },
  { name: "+lexical+semantic", channels: { identifier: true, lexical: true, semantic: true } },
];
const results = [];
for (const config of configs) {
  if (config.channels.semantic && (!embedder || embedder.dataBoundary !== "local")) {
    results.push({ config: config.name, skipped: embedder ? "embedding provider is not local; no paid calls in evaluation" : "AI_EMBEDDINGS_* not configured" });
    continue;
  }
  results.push(await evaluate(config, embedder));
}
await closeDb();

const report = {
  split, date: new Date().toISOString(), policy: POLICY, dataset: `eval/matching/${split}.json`,
  environment: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, node: process.version },
  note: "Small synthetic dataset: differences of one or two lines are within noise. Latency is a local development measurement.",
  results,
};
for (const r of results) {
  if ("skipped" in r) { console.log(`${r.config.padEnd(18)} skipped: ${r.skipped}`); continue; }
  console.log(`${r.config.padEnd(18)} R@1 ${r.recallAt1} R@5 ${r.recallAt5} R@10 ${r.recallAt10} | pairs P ${r.pairPrecision} R ${r.pairRecall} FPR ${r.falsePositiveRate} FNR ${r.falseNegativeRate} | auto ${r.autoLinked} (precision ${r.autoLinkPrecision}) review ${r.humanReviewRate} | ${r.latency.matchingMsPerLine} ms/line, index ${r.latency.indexingMsPerLine} ms/line`);
}
if (outIndex > 0) writeFileSync(process.argv[outIndex + 1], `${JSON.stringify(report, null, 2)}\n`);
