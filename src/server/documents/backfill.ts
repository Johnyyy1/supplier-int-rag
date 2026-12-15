import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { assertDisposable } from "../db/disposable.ts";
import { closeDb, getDb, schema } from "../db/client.ts";
import { buildRepresentation, segments } from "./representation.ts";
import { extractTerms } from "../commercial/extract.ts";
import { storeRunArtifacts } from "../commercial/store.ts";

// Fill missing artifacts only. Never replace reviewed proposals or call a model.
const { extractionRuns: r, documentVersions: v, documents: d, extractedOffers: o, extractedLineItems: l } = schema;
export async function backfill() {
  await assertDisposable(process.env.DATABASE_URL!);
  const db = getDb();
  const runs = await db
    .select({
      runId: r.id,
      documentVersionId: v.id,
      documentId: d.id,
      supplierId: d.supplierId,
      workspaceId: d.workspaceId,
      projectId: d.projectId,
    })
    .from(r)
    .innerJoin(v, eq(r.documentVersionId, v.id))
    .innerJoin(d, eq(v.documentId, d.id))
    .where(
      and(
        eq(r.workspaceId, d.workspaceId),
        eq(v.workspaceId, d.workspaceId),
        isNull(d.deletedAt),
        ne(r.status, "failed"),
        isNotNull(r.parsed),
      ),
    );
  let filled = 0;
  for (const ids of runs)
    await db.transaction(async (tx) => {
      const [run] = await tx.select({ parsed: r.parsed }).from(r).where(eq(r.id, ids.runId)).for("update");
      if (!run?.parsed) return;
      const existing = await tx.execute(
        sql`select 1 from document_chunks where run_id=${ids.runId} union all select 1 from commercial_terms where run_id=${ids.runId} limit 1`,
      );
      if (existing.length) return;
      const rows = await tx
        .select({ row: l.sourceRowId })
        .from(l)
        .innerJoin(o, eq(l.offerId, o.id))
        .where(eq(o.runId, ids.runId));
      const rep = buildRepresentation(run.parsed);
      await storeRunArtifacts(tx, ids, rep, extractTerms(segments(rep, new Set(rows.map((x) => x.row)))));
      filled++;
    });
  return { scanned: runs.length, filled };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    console.log(await backfill());
  } finally {
    await closeDb();
  }
}
