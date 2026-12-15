import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "../db/client.ts";
import { isUuid, RequestError } from "../records.ts";

/**
 * Order-level and line-level commercial terms a reviewer records for one offer
 * document: delivery, fees, minimum order value, availability and quantity
 * breaks. Extraction does not structure these, so a person states them, with
 * a note saying where in the offer they come from. Every save is a new row;
 * the latest applies; nothing is ever defaulted to zero ("unknown" is explicit).
 */

const DECIMAL = /^\d{1,12}(\.\d{1,6})?$/;
const decimal = z.string().trim().regex(DECIMAL, "Neplatné číslo.");
const positive = decimal.refine((v) => Number(v) > 0, "Musí být větší než nula.");
export const ChargeInput = z.discriminatedUnion("state", [
  z.object({ state: z.literal("unknown") }).strict(),
  z.object({ state: z.literal("none") }).strict(),
  z.object({ state: z.literal("known"), amount: decimal, vat: z.enum(["excl", "incl"]), vatRate: decimal.refine((v) => Number(v) <= 100).nullable() }).strict(),
]);
export type ChargeInput = z.infer<typeof ChargeInput>;

export const OfferTermsPayload = z.object({
  deliveryFee: ChargeInput,
  freeDeliveryFrom: ChargeInput,
  orderFee: ChargeInput,
  minimumOrderValue: ChargeInput,
  lines: z.record(z.string().max(80), z.object({
    availableQuantity: decimal.nullable(),
    discounts: z.array(z.object({ fromQuantity: positive, unitPrice: decimal }).strict()).max(20),
  }).strict()).refine((lines) => Object.keys(lines).length <= 5000, "Příliš mnoho řádků."),
}).strict();
export type OfferTermsPayload = z.infer<typeof OfferTermsPayload>;

export const EMPTY_TERMS: OfferTermsPayload = { deliveryFee: { state: "unknown" }, freeDeliveryFrom: { state: "unknown" }, orderFee: { state: "unknown" }, minimumOrderValue: { state: "unknown" }, lines: {} };

const OfferTermsInput = z.object({
  documentVersionId: z.uuid(),
  /** Optimistic check: the terms row the reviewer saw (null = none yet). */
  expectedTermsId: z.uuid().nullable(),
  terms: OfferTermsPayload,
  note: z.string().trim().min(1, "Uveďte, odkud podmínky pocházejí.").max(2000),
}).strict();

type Reader = Pick<ReturnType<typeof getDb>, "select">;

/** Latest terms row per document version, workspace-scoped. */
export async function latestOfferTerms(db: Reader, workspaceId: string, versionIds: string[]) {
  const result = new Map<string, typeof schema.offerTerms.$inferSelect>();
  if (!versionIds.length) return result;
  const rows = await db.select().from(schema.offerTerms)
    .where(and(eq(schema.offerTerms.workspaceId, workspaceId), inArray(schema.offerTerms.documentVersionId, versionIds)))
    .orderBy(desc(schema.offerTerms.sequence));
  for (const row of rows) if (!result.has(row.documentVersionId)) result.set(row.documentVersionId, row);
  return result;
}

export async function recordOfferTerms(workspaceId: string, actor: string, projectId: string, raw: unknown) {
  if (!isUuid(projectId)) throw new RequestError(404, "Projekt neexistuje.");
  const parsed = OfferTermsInput.safeParse(raw);
  if (!parsed.success) throw new RequestError(400, parsed.error.issues[0]?.message ?? "Neplatné obchodní podmínky.");
  const input = parsed.data;
  if (input.terms.freeDeliveryFrom.state === "known" && input.terms.deliveryFee.state !== "known")
    throw new RequestError(400, "Hranice dopravy zdarma má smysl jen u známé ceny dopravy.");
  return getDb().transaction(async (tx) => {
    // The version row lock serializes concurrent saves for one offer; it must be the latest version of a document in this project.
    const [version] = await tx.select({ id: schema.documentVersions.id }).from(schema.documentVersions)
      .innerJoin(schema.documents, eq(schema.documents.id, schema.documentVersions.documentId))
      .where(and(
        eq(schema.documentVersions.workspaceId, workspaceId), eq(schema.documentVersions.id, input.documentVersionId), eq(schema.documents.projectId, projectId), isNull(schema.documents.deletedAt),
        sql`${schema.documentVersions.version} = (select max(v2.version) from document_versions v2 where v2.document_id = ${schema.documents.id})`,
      ))
      .for("update", { of: schema.documentVersions });
    if (!version) throw new RequestError(404, "Nabídka neexistuje.");
    const current = (await latestOfferTerms(tx, workspaceId, [version.id])).get(version.id);
    if ((current?.id ?? null) !== input.expectedTermsId) throw new RequestError(409, "Podmínky mezitím změnil někdo jiný. Obnovte stránku.");
    const [row] = await tx.insert(schema.offerTerms).values({ workspaceId, documentVersionId: version.id, terms: input.terms, note: input.note, actor }).returning();
    return row;
  });
}
