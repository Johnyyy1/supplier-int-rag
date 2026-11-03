// Document processing worker. Run: npm run worker
// Separate from the web server so processing survives closed browsers and
// never blocks an HTTP request. Safe to run several instances.
import { hostname } from "node:os";
import { closeDb } from "./db/client.ts";
import { claimJob, completeJob, failJob, recoverStaleJobs, retryJob, setStage, type ClaimedJob } from "./jobs.ts";
import { ProviderError, providerFromEnv, type ExtractionProvider } from "./pipeline/extract/providers.ts";
import { processDocument } from "./pipeline/process.ts";
import { PermanentError } from "./pipeline/types.ts";
import { storageFromEnv } from "./storage.ts";

const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000);
const JOB_TIMEOUT_MS = Number(process.env.JOB_TIMEOUT_MS ?? 20 * 60 * 1000);
const workerId = `${hostname()}:${process.pid}`;

/** Structured logs: ids, codes and timings only, never document contents. */
const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), worker: workerId, event, ...fields }));

export async function runJob(job: ClaimedJob, provider: ExtractionProvider, storage = storageFromEnv()) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Job timed out")), JOB_TIMEOUT_MS);
  log("job.start", { job: job.id, version: job.documentVersionId, format: job.format, attempt: job.attempts });
  try {
    const bytes = await storage.get(job.storageKey);
    const result = await processDocument({
      bytes,
      format: job.format,
      provider,
      signal: controller.signal,
      onStage: (stage) => setStage(job, stage),
    });
    await completeJob(job, result);
    log("job.done", { job: job.id, status: result.status, ...result.diagnostics });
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

async function main() {
  const provider = providerFromEnv();
  if (!provider) {
    console.error("EXTRACTION_PROVIDER must be 'anthropic' or 'ollama'. See docs/ingestion-pipeline.md.");
    process.exit(1);
  }
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      stopping = true; // finish the current job; a hard kill is recovered by recoverStaleJobs
      log("worker.stopping", { signal });
    });
  log("worker.start", { provider: provider.name, model: provider.model });
  let lastRecovery = 0;
  while (!stopping) {
    try {
      if (Date.now() - lastRecovery > 60_000) {
        const recovered = await recoverStaleJobs(Math.ceil((JOB_TIMEOUT_MS * 1.5) / 1000));
        if (recovered) log("worker.recovered", { jobs: recovered });
        lastRecovery = Date.now();
      }
      const job = await claimJob(workerId);
      if (job) await runJob(job, provider);
      else await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    } catch {
      log("worker.error");
      await new Promise((resolve) => setTimeout(resolve, POLL_MS * 5));
    }
  }
  await closeDb();
  log("worker.stopped");
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
