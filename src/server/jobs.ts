import { and, eq, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "./db/client.ts";
import { enqueueMatching } from "./matching/jobs.ts";
import type { ProcessResult } from "./pipeline/process.ts";
import { storeRunArtifacts } from "./commercial/store.ts";

/**
 * Durable job queue on PostgreSQL. Workers claim with FOR UPDATE SKIP LOCKED,
 * so any number can run; a partial unique index allows one active job per
 * document version; results are written in one transaction with the job's
 * completion, so a retry can never leave duplicate rows behind.
 */

const { processingJobs: jobs, documentVersions: versions, documents, extractionRuns: runs } = schema;
const { extractedOffers: offers, extractedLineItems: items } = schema;

export interface ClaimedJob {
  id: string;
  workspaceId: string;
  documentVersionId: string;
  attempts: number;
  maxAttempts: number;
  startedAt: Date;
  storageKey: string;
  format: "pdf" | "xlsx" | "csv";
  projectId: string;
  supplierId: string;
  documentId: string;
}

export async function claimJob(workerId: string): Promise<ClaimedJob | null> {
  const db = getDb();
  const claimed = await db.execute<{ id: string }>(sql`
    update ${jobs} set status = 'running', locked_at = now(), locked_by = ${workerId}, attempts = attempts + 1
    where id = (
      select id from ${jobs}
      where status = 'queued' and run_after <= now()
      order by run_after, created_at
      for update skip locked
      limit 1
    )
    returning id`);
  const id = claimed[0]?.id;
  if (!id) return null;
  const [row] = await db
    .select({
      id: jobs.id,
      workspaceId: jobs.workspaceId,
      documentVersionId: jobs.documentVersionId,
      attempts: jobs.attempts,
      maxAttempts: jobs.maxAttempts,
      storageKey: versions.storageKey,
      format: documents.format,
      projectId: documents.projectId,
      supplierId: documents.supplierId,
      documentId: documents.id,
    })
    .from(jobs)
    .innerJoin(versions, eq(versions.id, jobs.documentVersionId))
    .innerJoin(documents, eq(documents.id, versions.documentId))
    .where(eq(jobs.id, id));
  return { ...row, startedAt: new Date() };
}

// Lock the attempt before changing results: a reclaimed worker must not commit.
async function ownsAttempt(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], job: ClaimedJob) {
  const rows = await tx.select({ id: jobs.id }).from(jobs)
    .where(and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.attempts, job.attempts)))
    .for("update");
  return rows.length > 0;
}

export async function setStage(job: ClaimedJob, stage: "parsing" | "extracting") {
  await getDb().transaction(async (tx) => {
    if (!await ownsAttempt(tx, job)) return;
    await tx.update(versions)
      .set(stage === "parsing" ? { status: "parsing", parsingStartedAt: new Date() } : { status: "extracting", extractingStartedAt: new Date() })
      .where(eq(versions.id, job.documentVersionId));
  });
}

export async function completeJob(job: ClaimedJob, result: ProcessResult) {
  await getDb().transaction(async (tx) => {
    if (!await ownsAttempt(tx, job)) return;
    const [run] = await tx
      .insert(runs)
      .values({
        workspaceId: job.workspaceId,
        documentVersionId: job.documentVersionId,
        jobId: job.id,
        status: result.status,
        parser: result.versions.parser,
        parserVersion: result.versions.parserVersion,
        provider: result.versions.provider,
        model: result.versions.model,
        promptVersion: result.versions.promptVersion,
        schemaVersion: result.versions.schemaVersion,
        parsed: result.parsed,
        diagnostics: result.diagnostics,
        startedAt: job.startedAt,
      })
      .returning({ id: runs.id });
    const [offer] = await tx
      .insert(offers)
      .values({
        ...result.offer,
        workspaceId: job.workspaceId,
        runId: run.id,
        projectId: job.projectId,
        supplierId: job.supplierId,
        documentVersionId: job.documentVersionId,
      })
      .returning({ id: offers.id });
    if (result.items.length)
      await tx.insert(items).values(result.items.map((item) => ({ ...item, workspaceId: job.workspaceId, offerId: offer.id })));
    // Term proposals and retrieval chunks belong to the run; review decisions carry over by basis (commercial/store.ts).
    await storeRunArtifacts(tx, { workspaceId: job.workspaceId, projectId: job.projectId, supplierId: job.supplierId, documentId: job.documentId, documentVersionId: job.documentVersionId, runId: run.id }, result.representation, result.terms);
    const now = new Date();
    await tx
      .update(versions)
      .set({ status: result.status, currentRunId: run.id, finishedAt: now, errorCode: null, errorMessage: null })
      .where(eq(versions.id, job.documentVersionId));
    await tx.update(jobs).set({ status: "succeeded", finishedAt: now, lastError: null }).where(eq(jobs.id, job.id));
    // The new run is always current; review decisions carry over field by field where the evidence is unchanged.
    await enqueueMatching(tx, job.workspaceId, job.projectId);
  });
}

/** Terminal failure: the run is recorded with its error so the history shows what happened. */
export async function failJob(job: ClaimedJob, error: { code: string; message: string }, parser?: { name: string; version: string }) {
  await getDb().transaction(async (tx) => {
    if (!await ownsAttempt(tx, job)) return;
    const now = new Date();
    await tx
      .insert(runs)
      .values({
        workspaceId: job.workspaceId,
        documentVersionId: job.documentVersionId,
        jobId: job.id,
        status: "failed",
        parser: parser?.name ?? job.format,
        parserVersion: parser?.version ?? "unknown",
        errorCode: error.code,
        errorMessage: error.message,
        startedAt: job.startedAt,
      })
      .onConflictDoNothing();
    // A previous successful run stays current; only the status reports the failure.
    await tx
      .update(versions)
      .set({ status: "failed", errorCode: error.code, errorMessage: error.message, finishedAt: now })
      .where(eq(versions.id, job.documentVersionId));
    await tx.update(jobs).set({ status: "failed", finishedAt: now, lastError: error.message }).where(eq(jobs.id, job.id));
  });
}

/** Transient failure: back off exponentially (30 s, 2 min, …) and requeue. */
export async function retryJob(job: ClaimedJob, message: string) {
  const delaySeconds = 30 * 4 ** (job.attempts - 1);
  await getDb().transaction(async (tx) => {
    if (!await ownsAttempt(tx, job)) return;
    await tx
      .update(jobs)
      .set({ status: "queued", lockedAt: null, lockedBy: null, lastError: message, runAfter: sql`now() + make_interval(secs => ${delaySeconds})` })
      .where(eq(jobs.id, job.id));
    await tx
      .update(versions)
      .set({
        status: "queued",
        errorCode: "retrying",
        errorMessage: `Pokus ${job.attempts} z ${job.maxAttempts} selhal (${message}). Další pokus proběhne automaticky.`,
      })
      .where(eq(versions.id, job.documentVersionId));
  });
}

/**
 * Jobs whose worker died (crash, deploy, OOM) keep their lock forever unless
 * reclaimed. After `staleSeconds` they are requeued, or failed when out of attempts.
 */
export async function recoverStaleJobs(staleSeconds: number) {
  const db = getDb();
  const stale = await db
    .select({ id: jobs.id, attempts: jobs.attempts, maxAttempts: jobs.maxAttempts, documentVersionId: jobs.documentVersionId })
    .from(jobs)
    .where(and(eq(jobs.status, "running"), sql`${jobs.lockedAt} < now() - make_interval(secs => ${staleSeconds})`));
  for (const job of stale) {
    const exhausted = job.attempts >= job.maxAttempts;
    await db.transaction(async (tx) => {
      const recovered = await tx
        .update(jobs)
        .set(exhausted ? { status: "failed", finishedAt: new Date(), lastError: "Worker stopped responding" } : { status: "queued", lockedAt: null, lockedBy: null, lastError: "Worker stopped responding" })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, "running"), sql`${jobs.lockedAt} < now() - make_interval(secs => ${staleSeconds})`))
        .returning({ id: jobs.id });
      if (!recovered.length) return;
      await tx
        .update(versions)
        .set(
          exhausted
            ? { status: "failed", errorCode: "worker_lost", errorMessage: "Zpracování opakovaně nedoběhlo.", finishedAt: new Date() }
            : { status: "queued", errorCode: "retrying", errorMessage: "Zpracování bylo přerušeno, opakujeme." },
        )
        .where(eq(versions.id, job.documentVersionId));
    });
  }
  return stale.length;
}
