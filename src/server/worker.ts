// Document processing worker. Run: npm run worker
// Separate from the web server so processing survives closed browsers and
// never blocks an HTTP request. Safe to run several instances.
import { hostname } from "node:os";
import { indexChunkEmbeddings } from "./retrieval/documents.ts";
import { getDb, closeDb, runAsTenant } from "./db/client.ts";
import { claimJob, completeJob, failJob, recoverStaleJobs, retryJob, setStage, type ClaimedJob } from "./jobs.ts";
import type { ModelClient } from "./ai/client.ts";
import { commercialTermsClientFromEnv, describeWorkload, extractionClientFromEnv, workloadFromEnv } from "./ai/config.ts";
import { ProviderError } from "./ai/core.ts";
import { embedderFromEnv, type Embedder } from "./ai/embeddings.ts";
import { claimMatchingRun, failRun, recoverStaleRuns, type MatchingRun } from "./matching/jobs.ts";
import { matchingConfig, runMatchingJob } from "./matching/service.ts";
import { processDocument } from "./pipeline/process.ts";
import { PermanentError } from "./pipeline/types.ts";
import { storageFromEnv } from "./storage.ts";

const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000);
const JOB_TIMEOUT_MS = Number(process.env.JOB_TIMEOUT_MS ?? 20 * 60 * 1000);
const MATCHING_STALE_SECONDS = Number(process.env.MATCHING_STALE_SECONDS ?? 600);
const workerId = `${hostname()}:${process.pid}`;

/** Structured logs: ids, codes and timings only, never document contents. */
const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), worker: workerId, event, ...fields }));

/** Processes one claimed job inside its workspace's database scope (row-level security applies). */
export function runJob(job: ClaimedJob, provider: ModelClient, storage = storageFromEnv(), termsProvider: ModelClient | null = null, embedder: Embedder | null = null) {
  return runAsTenant(job.workspaceId, () => processJob(job, provider, storage, termsProvider, embedder));
}

async function processJob(job: ClaimedJob, provider: ModelClient, storage: ReturnType<typeof storageFromEnv>, termsProvider: ModelClient | null, embedder: Embedder | null) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Job timed out")), JOB_TIMEOUT_MS);
  log("job.start", { job: job.id, version: job.documentVersionId, format: job.format, attempt: job.attempts });
  try {
    const bytes = await storage.get(job.storageKey);
    const result = await processDocument({
      bytes,
      format: job.format,
      provider, termsProvider,
      signal: controller.signal,
      traceId: job.id,
      onStage: (stage) => setStage(job, stage),
    });
    await completeJob(job, result);
    if (embedder) {
      try {
        const stats = await indexChunkEmbeddings(getDb(), embedder, job.workspaceId, { documentId: job.documentId, signal: controller.signal });
        log("document.indexed", { job: job.id, model: embedder.key, ...stats });
      } catch {
        log("document.embedding_failed", { job: job.id, model: embedder.key, fallback: "lexical" });
      }
    }
    const d = result.diagnostics;
    // Allow-listed fields only: diagnostics also hold table header text, which is document content.
    log("job.done", { job: job.id, status: result.status, rows: d.rows, items: d.acceptedItems, itemsMethod: d.itemsMethod, parseMs: d.parseMs, llmMs: d.llmMs, validationMs: d.validationMs, ai: d.ai });
  } catch (error) {
    if (error instanceof PermanentError) {
      await failJob(job, { code: error.code, message: error.message });
      log("job.failed", { job: job.id, code: error.code });
    } else if (job.attempts < job.maxAttempts && !(error instanceof ProviderError && !error.retryable)) {
      const message = error instanceof ProviderError ? error.message : "Interní chyba zpracování";
      await retryJob(job, message);
      log("job.retry", { job: job.id, attempt: job.attempts });
    } else {
      const code = error instanceof ProviderError ? "extraction_failed" : "internal_error";
      const message =
        error instanceof ProviderError
          ? `Extrakce selhala: ${error.message}`
          : "Zpracování opakovaně selhalo. Zkuste dokument zpracovat znovu, případně kontaktujte podporu.";
      await failJob(job, { code, message });
      log("job.failed", { job: job.id, code });
    }
  } finally {
    clearTimeout(timeout);
  }
}

/** One bounded matching batch. Failures are retried with backoff by the matching queue. */
export const runMatching = (run: MatchingRun, embedder: Embedder | null) => runAsTenant(run.workspaceId, () => matchOnce(run, embedder));

async function matchOnce(run: MatchingRun, embedder: Embedder | null) {
  log("matching.start", { run: run.id, project: run.projectId, attempt: run.attempts });
  try {
    const outcome = await runMatchingJob(run, matchingConfig(embedder));
    log("matching.done", { run: run.id, outcome });
  } catch (error) {
    await failRun(run, error instanceof ProviderError ? error.message : "Interní chyba párování");
    // The detail stays in the operator log; users see the generic message stored on the run.
    log("matching.failed", { run: run.id, code: error instanceof ProviderError ? error.code : "internal_error", error: String((error as Error)?.stack ?? error).slice(0, 2000) });
  }
}

async function main() {
  const config = workloadFromEnv("extraction");
  const provider = extractionClientFromEnv();
  if (!config || !provider) {
    console.error("Set AI_EXTRACTION_PROVIDER (ollama, openai, anthropic or gemini) and AI_EXTRACTION_MODEL. See docs/ai-infrastructure.md.");
    process.exit(1);
  }
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      stopping = true; // finish the current job; a hard kill is recovered by recoverStaleJobs
      log("worker.stopping", { signal });
    });
  const embedder = embedderFromEnv();
  const termsProvider = commercialTermsClientFromEnv();
  log("worker.start", { ...describeWorkload(config), embeddings: embedder ? { key: embedder.key, dataBoundary: embedder.dataBoundary } : null });
  let lastRecovery = 0;
  while (!stopping) {
    try {
      if (Date.now() - lastRecovery > 60_000) {
        const recovered = await recoverStaleJobs(Math.ceil((JOB_TIMEOUT_MS * 1.5) / 1000));
        const recoveredRuns = await recoverStaleRuns(MATCHING_STALE_SECONDS);
        if (recovered || recoveredRuns) log("worker.recovered", { jobs: recovered, matchingRuns: recoveredRuns });
        lastRecovery = Date.now();
      }
      // Alternate: one document job, then one bounded matching batch, so neither queue starves the other.
      const job = await claimJob(workerId);
      if (job) await runJob(job, provider, undefined, termsProvider, embedder);
      const run = await claimMatchingRun(workerId);
      if (run) await runMatching(run, embedder);
      if (!job && !run) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    } catch {
      log("worker.error");
      await new Promise((resolve) => setTimeout(resolve, POLL_MS * 5));
    }
  }
  await closeDb();
  log("worker.stopped");
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
