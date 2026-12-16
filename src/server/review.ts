import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { inferredAssumptions, ITEM_FIELDS, OFFER_FIELDS } from "../lib/review.ts";
import { getDb, schema } from "./db/client.ts";
import { enqueueMatching } from "./matching/jobs.ts";
import { BASE_UNITS, CURRENCIES } from "./pipeline/units.ts";
import { getDocumentDetail, isUuid, RequestError } from "./records.ts";

export const ReviewInput = z.object({
  runId: z.uuid(),
  revision: z.number().int().nonnegative(),
  target: z.string().max(80),
  action: z.enum(["correct", "approve", "approve_record", "bulk", "confirm_assumption"]),
  field: z.string().max(80).optional(),
  value: z.string().max(5000).nullable().optional(),
}).strict();

const NUMERIC = new Set(["quantity", "packageSize", "unitPrice", "priceBasisQuantity", "totalPrice", "vatRate", "minimumOrderQuantity", "deliveryDays"]);
const UNIT_FIELDS = new Set(["unit", "packageUnit", "priceBasisUnit"]);

/** Trust boundary for reviewer input: only values the extraction pipeline itself could have produced. */
/** Validates a reviewer value and returns it in canonical form (decimal comma and spaced thousands accepted). */
export function validateCorrection(field: string, value: string | null) {
  if (value === null) return null;
  if (NUMERIC.has(field)) {
    const compact = value.replace(/[\s\u00a0]/g, "");
    // "1.234,5" or "1,234.5" are ambiguous between locales: refuse rather than guess.
    if (!(compact.includes(",") && compact.includes("."))) value = compact.replace(",", ".");
  }
  if (NUMERIC.has(field) && (!/^\d{1,14}(\.\d{1,6})?$/.test(value) || (field === "priceBasisQuantity" && Number(value) <= 0) || (field === "deliveryDays" && !/^\d+$/.test(value)) || (field === "vatRate" && Number(value) > 100)))
    throw new RequestError(400, "Neplatné číslo. Zadejte např. 1250,50 bez oddělovače tisíců s tečkou.");
  if (UNIT_FIELDS.has(field) && !(BASE_UNITS as readonly string[]).includes(value)) throw new RequestError(400, `Jednotka musí být ${BASE_UNITS.join(", ")}.`);
  if (field === "currency" && !(CURRENCIES as readonly string[]).includes(value)) throw new RequestError(400, `Měna musí být ${CURRENCIES.join(", ")}.`);
  if (["priceIncludesVat", "pricesIncludeVat"].includes(field) && !["incl", "excl"].includes(value)) throw new RequestError(400, "DPH musí být incl nebo excl.");
  if (["offerDate", "validUntil"].includes(field) && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value))
    throw new RequestError(400, "Neplatné datum YYYY-MM-DD.");
  return value;
}

/**
 * Appends review decisions for the current run. Locks only the document
 * version row (optimistic revision check on top), then queues a matching
 * refresh for the project in the same transaction. Lock order: version → matching_runs.
 */
export async function reviewDocument(workspaceId: string, actor: string, documentId: string, raw: unknown) {
  if (!isUuid(documentId)) throw new RequestError(404, "Dokument neexistuje.");
  const parsed = ReviewInput.safeParse(raw);
  if (!parsed.success) throw new RequestError(400, "Neplatný požadavek kontroly.");
  const input = parsed.data;
  return getDb().transaction(async (tx) => {
    // Only the latest version is reviewable (the one getDocumentDetail shows). Without the order, a
    // document with several versions locked an arbitrary row and refused valid reviews with 409.
    const [version] = await tx.select().from(schema.documentVersions)
      .where(and(eq(schema.documentVersions.workspaceId, workspaceId), eq(schema.documentVersions.documentId, documentId)))
      .orderBy(desc(schema.documentVersions.version)).limit(1)
      .for("update");
    if (!version) throw new RequestError(404, "Dokument neexistuje.");
    if (version.currentRunId !== input.runId || ["queued", "parsing", "extracting"].includes(version.status))
      throw new RequestError(409, "Dokument se změnil nebo zpracovává. Obnovte stránku.");
    const detail = await getDocumentDetail(workspaceId, documentId, tx);
    if (!detail) throw new RequestError(404, "Dokument neexistuje.");
    // A version added after the lock was taken: refuse rather than write decisions against a version nobody saw.
    if (detail.version.id !== version.id) throw new RequestError(409, "Dokument se změnil nebo zpracovává. Obnovte stránku.");
    if (!detail.offer) throw new RequestError(409, "Chybí extrakce.");
    if (detail.reviewRevision !== input.revision) throw new RequestError(409, "Jiný kontrolor změnil data. Obnovte stránku.");

    const rows: (typeof schema.reviewEvents.$inferInsert)[] = [];
    if (input.action === "confirm_assumption") {
      // One deliberate decision about one inferred value, applied to the records that share it.
      const group = inferredAssumptions(detail.reviewed).find((g) => g.fields.includes(input.field ?? "") && g.value === input.value);
      if (!group) throw new RequestError(409, "Předpoklad se mezitím změnil. Obnovte stránku.");
      for (const target of group.targets) {
        const record = detail.reviewed.find((r) => r.target === target)!;
        for (const field of group.fields)
          rows.push({ workspaceId, documentVersionId: version.id, runId: input.runId, target, field, value: validateCorrection(field, record.fields[field].value), action: "approve", actor });
      }
      await tx.insert(schema.reviewEvents).values(rows);
      await enqueueMatching(tx, workspaceId, detail.document.projectId);
      return { revision: detail.reviewRevision + rows.length };
    }
    const selected = input.action === "bulk" ? detail.reviewed.filter((r) => r.bulkEligible && !r.approved) : detail.reviewed.filter((r) => r.target === input.target);
    if (!selected.length) throw new RequestError(400, "Žádné způsobilé záznamy.");
    for (const record of selected) {
      const names: readonly string[] = record.target === "offer" ? OFFER_FIELDS : ITEM_FIELDS;
      const fields = input.action === "bulk" || input.action === "approve_record" ? names : [input.field ?? ""];
      if (!fields.every((f) => names.includes(f))) throw new RequestError(400, "Neznámé pole.");
      if (input.action === "approve_record" && record.blockers.length) throw new RequestError(400, `Opravte nejprve: ${record.blockers.join(", ")}.`);
      for (const field of fields) {
        const value = validateCorrection(field, input.action === "correct" ? input.value ?? null : record.fields[field].value);
        rows.push({ workspaceId, documentVersionId: version.id, runId: input.runId, target: record.target, field, value, action: input.action === "correct" ? "correct" : "approve", actor });
      }
    }
    await tx.insert(schema.reviewEvents).values(rows);
    await enqueueMatching(tx, workspaceId, detail.document.projectId);
    return { revision: detail.reviewRevision + rows.length };
  });
}
