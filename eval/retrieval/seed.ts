import { eq } from "drizzle-orm";
import { schema, type Db } from "../../src/server/db/client.ts";

export async function seed(db: Db, workspaceId: string, documents: string[], historicalIndex = 0, historicalText = "obsolete LTN16B1.") {
  const current = new Map<string, number>();
  let historicalVersionId: string | undefined;
  let historicalRunId: string | undefined;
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
    for (const version of i === historicalIndex ? [1, 2] : [1]) {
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
      if (i === historicalIndex && version === 1) historicalVersionId = v.id;
      for (const stale of i === historicalIndex && version === 2 ? [true, false] : [false]) {
        const [job] = await db
          .insert(schema.processingJobs)
          .values({ workspaceId, documentVersionId: v.id, status: "succeeded" })
          .returning();
        const body = i === historicalIndex && (version === 1 || stale) ? historicalText : text;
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
        if (i === historicalIndex && version === 1) historicalRunId = run.id;
        if (!stale && (i !== historicalIndex || version === 2)) current.set(run.id, i);
      }
    }
  }  return { current, historicalVersionId, historicalRunId };
}
