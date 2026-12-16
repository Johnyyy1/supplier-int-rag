import { and, eq, sql } from "drizzle-orm";
import { POLICY } from "../../lib/matching/engine.ts";
import { getDb, pgCode, runAsTenant, schema, type Db } from "../db/client.ts";

/**
 * Matching job queue on PostgreSQL.
 *
 * Lock order, everywhere a transaction takes more than one row lock:
 *   matching_runs → supplier_products (ascending id) → products (ascending id)
 * A transaction that inserts a queued matching run does so as its last write
 * and takes no row lock afterwards. Reads take no locks at all. Project rows
 * are never locked by matching.
 *
 * Fairness: a project has at most one queued run (partial unique index), runs
 * are claimed oldest-first across projects, a project whose documents are still
 * being extracted is skipped rather than blocking the queue head, and each run
 * processes a bounded batch, re-queuing itself at the back for the rest.
 */

const { matchingRuns: runs } = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type MatchingRun = typeof runs.$inferSelect;

export const MAX_ATTEMPTS = 3;

/** Queue (or restart) matching for a project. Safe to call from any transaction as its last write. */
export async function enqueueMatching(tx: Tx | Db, workspaceId: string, projectId: string, delaySeconds = 0, cursor: string | null = null) {
  await tx.insert(runs)
    .values({ workspaceId, projectId, policy: POLICY, cursor, runAfter: sql`now() + make_interval(secs => ${delaySeconds})` })
    // A newer trigger restarts a waiting run from the first batch, so no change is skipped.
    .onConflictDoUpdate({ target: runs.projectId, targetWhere: sql`${runs.status} = 'queued'`, set: { cursor: null, policy: POLICY } });
}

/** Claims across workspaces through app_claim_matching_run (ids only); the run is read in its workspace. */
export async function claimMatchingRun(workerId: string, db: Db = getDb()): Promise<MatchingRun | null> {
  const [claimed] = await db.execute<{ id: string; workspace_id: string }>(sql`select id, workspace_id from app_claim_matching_run(${workerId})`);
  if (!claimed) return null;
  const [run] = await runAsTenant(claimed.workspace_id, () => getDb().select().from(runs).where(and(eq(runs.workspaceId, claimed.workspace_id), eq(runs.id, claimed.id))));
  return run;
}

/** Locks the run row if this worker still owns this attempt. A reclaimed worker must not commit. */
export async function ownsRun(tx: Tx, run: MatchingRun) {
  const rows = await tx.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.id, run.id), eq(runs.status, "running"), eq(runs.attempts, run.attempts)))
    .for("update");
  return rows.length > 0;
}

export async function finishRun(tx: Tx, run: MatchingRun, values: { fingerprint?: string | null; diagnostics: Record<string, unknown> }) {
  await tx.update(runs)
    .set({ status: "succeeded", fingerprint: values.fingerprint ?? null, result: values.diagnostics, finishedAt: new Date(), lockedAt: null, lockedBy: null, lastError: null })
    .where(eq(runs.id, run.id));
}

/** Transient failure: back off and requeue, or fail after MAX_ATTEMPTS. A newer queued run supersedes a retry. */
export async function failRun(run: MatchingRun, message: string, db: Db = getDb(), delaySeconds = 30 * 4 ** (run.attempts - 1)) {
  const failed = { status: "failed" as const, lockedAt: null, lockedBy: null, lastError: message, finishedAt: new Date() };
  await db.transaction(async (tx) => {
    if (!(await ownsRun(tx, run))) return;
    if (run.attempts >= MAX_ATTEMPTS) return void (await tx.update(runs).set(failed).where(eq(runs.id, run.id)));
    try {
      await tx.transaction((sp) => sp.update(runs)
        .set({ status: "queued", lockedAt: null, lockedBy: null, lastError: message, runAfter: sql`now() + make_interval(secs => ${delaySeconds})` })
        .where(eq(runs.id, run.id)));
    } catch (error) {
      if (pgCode(error) !== "23505") throw error; // another run is already queued for this project
      await tx.update(runs).set({ ...failed, lastError: `${message} (superseded by a newer run)` }).where(eq(runs.id, run.id));
    }
  });
}

/** Runs whose worker died are requeued (or failed when out of attempts) after `staleSeconds`. */
export async function recoverStaleRuns(staleSeconds: number, db: Db = getDb()) {
  const stale = await db.execute<{ id: string; workspace_id: string }>(sql`select id, workspace_id from app_stale_work('matching', ${staleSeconds})`);
  for (const { id, workspace_id: workspaceId } of stale)
    await runAsTenant(workspaceId, async () => {
      const [run] = await getDb().select().from(runs).where(eq(runs.id, id));
      if (run) await failRun(run, "Worker stopped responding", getDb(), 0); // a lost worker is not the run's fault: no backoff
    });
  return stale.length;
}
