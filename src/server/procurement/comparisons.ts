import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { compareOffers } from "../../lib/procurement/engine.ts";
import type { EngineInput } from "../../lib/procurement/terms.ts";
import { getDb, schema, type Db } from "../db/client.ts";
import { readSnapshot } from "../matching/service.ts";
import { isUuid, RequestError } from "../records.ts";
import { buildEngineInput, pragueDate } from "./inputs.ts";
import { getRequest } from "./requests.ts";

/**
 * Stored comparisons. A comparison is the engine's pure output for one stored
 * input (request version + offer snapshot + policy + solver config). Running the
 * same input twice returns the stored row; new offers produce a new input hash
 * and therefore a new comparison, never a silent change to an old one.
 */

const { procurementComparisons: comparisons } = schema;

/** JSON with sorted keys, so the hash does not depend on property order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().filter((k) => (value as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
export const inputHash = (input: EngineInput) => createHash("sha256").update(canonicalJson(input)).digest("hex");

async function snapshotInput(workspaceId: string, requestId: string, asOf: string) {
  return readSnapshot(getDb(), async (tx) => {
    const snapshot = await getRequest(workspaceId, requestId, tx);
    if (!snapshot) throw new RequestError(404, "Požadavek neexistuje.");
    return { snapshot, ...(await buildEngineInput(tx, workspaceId, snapshot, asOf)) };
  });
}

/** Idempotent: the same request version and the same offer data yield the same stored comparison. */
export async function runComparison(workspaceId: string, actor: string, requestId: string, raw: unknown) {
  if (!isUuid(requestId)) throw new RequestError(404, "Požadavek neexistuje.");
  const expectedVersion = (raw as { expectedVersion?: unknown } | null)?.expectedVersion;
  if (!Number.isInteger(expectedVersion)) throw new RequestError(400, "Chybí verze požadavku.");
  const { snapshot, input, processing } = await snapshotInput(workspaceId, requestId, pragueDate());
  if (snapshot.request.currentVersion !== expectedVersion) throw new RequestError(409, "Požadavek mezitím upravil někdo jiný. Obnovte stránku.");
  if (snapshot.request.status === "archived") throw new RequestError(409, "Archivovaný požadavek nelze porovnávat.");
  if (!input.request.lines.length) throw new RequestError(400, "Požadavek nemá žádné řádky.");
  const hash = inputHash(input);
  const db = getDb();
  const find = () => db.select({ id: comparisons.id }).from(comparisons)
    .where(and(eq(comparisons.workspaceId, workspaceId), eq(comparisons.requestVersionId, input.request.versionId), eq(comparisons.inputHash, hash)));
  const [existing] = await find();
  if (existing) return { id: existing.id, reused: true };
  const started = performance.now();
  const result = compareOffers(input);
  const elapsedMs = Math.round(performance.now() - started);
  const [row] = await db.insert(comparisons).values({
    workspaceId, requestId, requestVersionId: input.request.versionId, inputHash: hash, policy: input.policy, solverVersion: input.solver.version,
    status: result.summary.status, verification: result.summary.verification, input, result, createdBy: actor,
    diagnostics: { elapsedMs, offers: input.offers.length, offerLines: input.lines.length, requestLines: input.request.lines.length, processingDocuments: processing, nodes: result.scenarios.reduce((n, s) => n + s.solver.nodes, 0) },
  }).onConflictDoNothing().returning({ id: comparisons.id });
  // A concurrent identical run won the insert; both callers get the same row.
  if (!row) return { id: (await find())[0]!.id, reused: true };
  return { id: row.id, reused: false };
}

type ComparisonReader = Pick<Db, "select" | "execute">;

export async function readComparison(workspaceId: string, comparisonId: string, db: ComparisonReader = getDb()) {
  if (!isUuid(comparisonId)) return null;
  const [row] = await db.select().from(comparisons).where(and(eq(comparisons.workspaceId, workspaceId), eq(comparisons.id, comparisonId)));
  return row ?? null;
}

export async function getComparison(workspaceId: string, comparisonId: string, reader?: ComparisonReader) {
  const row = await readComparison(workspaceId, comparisonId, reader);
  if (!row) return null;
  // Stale = the same request version, rebuilt today from current data, would be a different input.
  const [request] = await (reader ?? getDb()).select({ currentVersion: schema.procurementRequests.currentVersion }).from(schema.procurementRequests).where(and(eq(schema.procurementRequests.workspaceId, workspaceId), eq(schema.procurementRequests.id, row.requestId)));
  if (!request) return null;
  let dataChanged = false;
  if (request.currentVersion === row.input.request.version) {
    if (reader) {
      const current = await getRequest(workspaceId, row.requestId, reader);
      dataChanged = !current || inputHash((await buildEngineInput(reader, workspaceId, current, row.input.asOf)).input) !== row.inputHash;
    } else {
      const { input } = await snapshotInput(workspaceId, row.requestId, row.input.asOf);
      dataChanged = inputHash(input) !== row.inputHash;
    }
  }
  return {
    comparison: row,
    freshness: { requestChanged: request.currentVersion !== row.input.request.version, dataChanged, dateChanged: pragueDate() !== row.input.asOf },
  };
}

export async function listComparisons(workspaceId: string, requestId: string) {
  if (!isUuid(requestId)) return [];
  return getDb().select({ id: comparisons.id, requestVersionId: comparisons.requestVersionId, status: comparisons.status, verification: comparisons.verification, policy: comparisons.policy, solverVersion: comparisons.solverVersion, createdBy: comparisons.createdBy, createdAt: comparisons.createdAt })
    .from(comparisons).where(and(eq(comparisons.workspaceId, workspaceId), eq(comparisons.requestId, requestId))).orderBy(desc(comparisons.createdAt)).limit(50);
}
