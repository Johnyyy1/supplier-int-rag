import { enqueueMatching } from "./matching/jobs.ts";
import { loadTerms, termHistory } from "./commercial/store.ts";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { applicableEvents, fieldBasis, reviewedRecord, type ReviewEvent } from "../lib/review.ts";
import { getDb, pgCode, schema } from "./db/client.ts";
import { LIMITS } from "./pipeline/parse/limits.ts";
import { checkSignature } from "./pipeline/parse/signature.ts";
import type { DocumentFormat } from "./pipeline/types.ts";
import { storageFromEnv, storageKey, type ObjectStorage } from "./storage.ts";

/**
 * Workspace-scoped data access for real uploads. Every function takes the
 * workspace id from the session and filters on it; a record from another
 * workspace is indistinguishable from a missing one.
 */

const { projects, suppliers, documents, documentVersions: versions, processingJobs: jobs, extractionRuns: runs } = schema;
const { extractedOffers: offers, extractedLineItems: items, reviewEvents } = schema;

/** Plain reads only. Writers pass their transaction so they see their own state; nothing here locks. */
type Reader = Pick<ReturnType<typeof getDb>, "select">;

export class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

export const normalizeName = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("cs")
    .replace(/\s+/g, " ")
    .trim();

const CONTENT_TYPES: Record<DocumentFormat, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};

export function formatFromFilename(filename: string): DocumentFormat | null {
  const extension = filename.split(".").pop()?.toLowerCase();
  return extension === "pdf" || extension === "xlsx" || extension === "csv" ? extension : null;
}

// --- projects ---

export async function createProject(
  workspaceId: string,
  input: { name: string; baseCurrency: string; description?: string; requestedItems?: string; deliveryDeadline?: string | null },
) {
  const name = input.name?.trim();
  if (!name || name.length > 200) throw new RequestError(400, "Zadejte název projektu (nejvýše 200 znaků).");
  if (!["CZK", "EUR"].includes(input.baseCurrency)) throw new RequestError(400, "Nepodporovaná referenční měna.");
  if (input.deliveryDeadline && !/^\d{4}-\d{2}-\d{2}$/.test(input.deliveryDeadline))
    throw new RequestError(400, "Neplatný termín dodání.");
  const [project] = await getDb()
    .insert(projects)
    .values({
      workspaceId,
      name,
      baseCurrency: input.baseCurrency,
      description: String(input.description ?? "").slice(0, 5000),
      requestedItems: (input.requestedItems ?? "").slice(0, 20000),
      deliveryDeadline: input.deliveryDeadline || null,
    })
    .returning();
  return project;
}

export async function listProjects(workspaceId: string) {
  return getDb()
    .select({
      id: projects.id,
      name: projects.name,
      baseCurrency: projects.baseCurrency,
      requestedItems: projects.requestedItems,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
      documentCount: sql<number>`(select count(*)::int from ${documents} d where d.project_id = ${projects}.id)`,
      supplierCount: sql<number>`(select count(distinct d.supplier_id)::int from ${documents} d where d.project_id = ${projects}.id)`,
    })
    .from(projects)
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(desc(projects.updatedAt));
}

export async function getProject(workspaceId: string, projectId: string) {
  if (!isUuid(projectId)) return null;
  const [project] = await getDb()
    .select()
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, projectId)));
  if (!project) return null;
  const docs = await listDocuments(workspaceId, { projectId });
  const currentRunIds = docs.map((d) => d.currentRunId).filter((id): id is string => !!id);
  const projectOffers = currentRunIds.length
    ? await getDb()
        .select({
          id: offers.id,
          runId: offers.runId,
          supplierId: offers.supplierId,
          supplierNameText: offers.supplierNameText,
          currency: offers.currency,
          offerDate: offers.offerDate,
          validUntil: offers.validUntil,
          pricesIncludeVat: offers.pricesIncludeVat,
          paymentTerms: offers.paymentTerms,
          deliveryTerms: offers.deliveryTerms,
          reviewStatus: offers.reviewStatus,
          itemCount: sql<number>`(select count(*)::int from ${items} i where i.offer_id = ${offers}.id)`,
          reviewCount: sql<number>`(select count(*)::int from ${items} i where i.offer_id = ${offers}.id and i.review_status = 'needs_review')`,
        })
        .from(offers)
        .where(and(eq(offers.workspaceId, workspaceId), inArray(offers.runId, currentRunIds)))
    : [];
  return {
    project,
    documents: docs,
    offers: projectOffers.map((offer) => {
      const doc = docs.find((d) => d.currentRunId === offer.runId);
      // Review state, not the extraction flag, decides whether an offer is approved.
      return { ...offer, reviewStatus: doc?.status === "completed" ? ("ok" as const) : ("needs_review" as const), reviewCount: doc?.reviewCount ?? offer.reviewCount, documentId: doc?.id ?? null, supplierName: doc?.supplierName ?? null };
    }),
  };
}

// --- suppliers ---

/** One supplier identity per normalized name, so "ELMAT s.r.o." uploaded twice stays one supplier. */
export async function findOrCreateSupplier(workspaceId: string, name: string) {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 200) throw new RequestError(400, "Přiřaďte souboru dodavatele (nejvýše 200 znaků).");
  const normalizedName = normalizeName(clean);
  const db = getDb();
  await db.insert(suppliers).values({ workspaceId, name: clean, normalizedName }).onConflictDoNothing();
  const [supplier] = await db
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.workspaceId, workspaceId), eq(suppliers.normalizedName, normalizedName)));
  return supplier;
}

export async function listSuppliers(workspaceId: string) {
  return getDb()
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.workspaceId, workspaceId))
    .orderBy(asc(suppliers.name));
}

// --- documents ---

/** Caps queued extraction work per workspace so one tenant cannot starve the shared workers. */
async function assertQueueRoom(workspaceId: string) {
  const max = Number(process.env.MAX_PENDING_JOBS_PER_WORKSPACE ?? 50);
  // shortcut: count-then-insert can overshoot by concurrent uploads; acceptable for a soft fairness cap.
  const [{ pending }] = await getDb()
    .select({ pending: sql<number>`count(*)::int` })
    .from(jobs)
    .where(and(eq(jobs.workspaceId, workspaceId), inArray(jobs.status, ["queued", "running"])));
  if (pending >= max) throw new RequestError(429, "Ve frontě je příliš mnoho dokumentů. Počkejte na dokončení zpracování.");
}

/**
 * Validates and stores an upload, then queues processing. The extension
 * decides the claimed format, the bytes must match it, and the browser's
 * MIME type is ignored. The response returns before any parsing starts.
 */
export async function createUpload(
  workspaceId: string,
  input: { projectId: string; supplierName: string; filename: string; bytes: Uint8Array },
  storage: ObjectStorage = storageFromEnv(),
) {
  const filename = input.filename.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 255);
  const format = formatFromFilename(filename);
  if (!format) throw new RequestError(415, "Nahrajte soubor PDF, XLSX nebo CSV.");
  if (input.bytes.length > LIMITS.maxBytes) throw new RequestError(413, "Soubor je větší než 25 MB.");
  const problem = checkSignature(input.bytes, format);
  if (problem) throw new RequestError(415, problem);
  if (!isUuid(input.projectId)) throw new RequestError(404, "Projekt neexistuje.");

  const db = getDb();
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, input.projectId)));
  if (!project) throw new RequestError(404, "Projekt neexistuje.");
  await assertQueueRoom(workspaceId);

  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const [duplicate] = await db
    .select({ id: documents.id, filename: documents.filename })
    .from(versions)
    .innerJoin(documents, eq(documents.id, versions.documentId))
    .where(and(eq(versions.workspaceId, workspaceId), eq(versions.sha256, sha256), eq(documents.projectId, project.id), isNull(documents.deletedAt)));
  if (duplicate)
    throw Object.assign(new RequestError(409, `Stejný soubor už v projektu je („${duplicate.filename}“).`), {
      documentId: duplicate.id,
    });

  const supplier = await findOrCreateSupplier(workspaceId, input.supplierName);
  const documentId = randomUUID();
  const versionId = randomUUID();
  const key = storageKey(workspaceId, documentId, versionId);
  await storage.put(key, input.bytes);
  try {
    await db.transaction(async (tx) => {
      const now = new Date();
      await tx.insert(documents).values({ id: documentId, workspaceId, projectId: project.id, supplierId: supplier.id, filename, format });
      await tx.insert(versions).values({
        id: versionId,
        workspaceId,
        documentId,
        version: 1,
        storageKey: key,
        sizeBytes: input.bytes.length,
        sha256,
        contentType: CONTENT_TYPES[format],
        status: "queued",
        uploadedAt: now,
        queuedAt: now,
      });
      await tx.insert(jobs).values({ workspaceId, documentVersionId: versionId });
      await tx.update(projects).set({ updatedAt: now }).where(eq(projects.id, project.id));
    });
  } catch (error) {
    await storage.delete(key); // no orphaned originals when the database write fails
    throw error;
  }
  return { id: documentId, filename, format, supplierId: supplier.id, status: "queued" as const };
}

/** Latest version of each document, with item counts from its current run. */
export async function listDocuments(workspaceId: string, filter: { projectId?: string; documentId?: string } = {}, db: Reader = getDb()) {
  const latest = sql`${versions.version} = (select max(v2.version) from ${versions} v2 where v2.document_id = ${documents.id})`;
  const docs = await db
    .select({
      id: documents.id,
      filename: documents.filename,
      format: documents.format,
      projectId: documents.projectId,
      projectName: projects.name,
      supplierId: documents.supplierId,
      supplierName: suppliers.name,
      createdAt: documents.createdAt,
      versionId: versions.id,
      version: versions.version,
      sizeBytes: versions.sizeBytes,
      status: versions.status,
      errorCode: versions.errorCode,
      errorMessage: versions.errorMessage,
      currentRunId: versions.currentRunId,
      finishedAt: versions.finishedAt,
      itemCount: sql<number>`(select count(*)::int from ${items} i join ${offers} o on o.id = i.offer_id where o.run_id = ${versions.currentRunId})`,
      reviewCount: sql<number>`(select count(*)::int from ${items} i join ${offers} o on o.id = i.offer_id where o.run_id = ${versions.currentRunId} and i.review_status = 'needs_review')`,
    })
    .from(documents)
    .innerJoin(versions, and(eq(versions.documentId, documents.id), latest))
    .innerJoin(projects, eq(projects.id, documents.projectId))
    .innerJoin(suppliers, eq(suppliers.id, documents.supplierId))
    .where(
      and(
        eq(documents.workspaceId, workspaceId),
        isNull(documents.deletedAt),
        filter.projectId ? eq(documents.projectId, filter.projectId) : undefined,
        filter.documentId ? eq(documents.id, filter.documentId) : undefined,
      ),
    )
    .orderBy(desc(documents.createdAt));
  const review = await reviewOverlay(db, workspaceId, docs.map((d) => ({ versionId: d.versionId, runId: d.currentRunId })));
  // Extraction alone never completes a document: it is complete when every record is approved.
  return docs.map((doc) => {
    const state = review.get(doc.versionId);
    if (!state?.records.length || !["completed", "needs_review"].includes(doc.status)) return doc;
    const pending = state.records.filter((r) => r.target !== "offer" && !r.approved).length;
    const approved = state.records.length > 1 && state.records.every((r) => r.approved);
    return { ...doc, reviewCount: pending, status: approved ? ("completed" as const) : ("needs_review" as const) };
  });
}

/**
 * Review decisions for the current run of each version. Decisions made on
 * earlier runs carry over field by field while their basis (machine value,
 * source text, cited cell) is unchanged; others are reported as superseded.
 */
export async function reviewOverlay(db: Reader, workspaceId: string, rows: { versionId: string; runId: string | null }[]) {
  const result = new Map<string, { records: ReturnType<typeof reviewedRecord>[]; history: (ReviewEvent & { sequence: number; id: string })[]; superseded: ReviewEvent[]; revision: number; offer: typeof offers.$inferSelect; items: (typeof items.$inferSelect)[] }>();
  const current = rows.filter((r): r is { versionId: string; runId: string } => !!r.runId);
  if (!current.length) return result;
  const events = await db.select().from(reviewEvents)
    .where(and(eq(reviewEvents.workspaceId, workspaceId), inArray(reviewEvents.documentVersionId, current.map((r) => r.versionId))))
    .orderBy(asc(reviewEvents.sequence));
  const runIds = [...new Set([...current.map((r) => r.runId), ...events.map((e) => e.runId)])];
  const runOffers = await db.select().from(offers).where(and(eq(offers.workspaceId, workspaceId), inArray(offers.runId, runIds)));
  const runItems = runOffers.length
    ? await db.select().from(items).where(and(eq(items.workspaceId, workspaceId), inArray(items.offerId, runOffers.map((o) => o.id)))).orderBy(asc(items.position))
    : [];
  const machine = (runId: string, target: string): Record<string, unknown> | undefined => {
    const offer = runOffers.find((o) => o.runId === runId);
    if (!offer) return undefined;
    return target === "offer" ? offer : runItems.find((i) => i.offerId === offer.id && i.sourceRowId === target);
  };
  for (const { versionId, runId } of current) {
    const offer = runOffers.find((o) => o.runId === runId);
    if (!offer) continue;
    const history = events.filter((e) => e.documentVersionId === versionId)
      .map((e) => ({ ...e, basis: e.runId === runId ? null : fieldBasis(machine(e.runId, e.target), e.field) }));
    const { applied, superseded } = applicableEvents(history, runId, (target) => machine(runId, target));
    const lines = runItems.filter((i) => i.offerId === offer.id);
    const records = [reviewedRecord("offer", offer, applied, superseded), ...lines.map((item) => reviewedRecord(item.sourceRowId, item, applied, superseded))];
    result.set(versionId, { records, history, superseded, revision: history.length, offer, items: lines });
  }
  return result;
}

export async function getDocumentDetail(workspaceId: string, documentId: string, db: Reader = getDb()) {
  if (!isUuid(documentId)) return null;
  const [doc] = await listDocuments(workspaceId, { documentId }, db);
  if (!doc) return null;
  // Storage key and hash stay server-side.
  const [version] = await db
    .select({
      id: versions.id,
      version: versions.version,
      status: versions.status,
      errorCode: versions.errorCode,
      errorMessage: versions.errorMessage,
      currentRunId: versions.currentRunId,
      uploadedAt: versions.uploadedAt,
      queuedAt: versions.queuedAt,
      parsingStartedAt: versions.parsingStartedAt,
      extractingStartedAt: versions.extractingStartedAt,
      finishedAt: versions.finishedAt,
    })
    .from(versions)
    .where(and(eq(versions.workspaceId, workspaceId), eq(versions.id, doc.versionId)));
  const runList = await db
    .select({
      id: runs.id,
      status: runs.status,
      parser: runs.parser,
      parserVersion: runs.parserVersion,
      provider: runs.provider,
      model: runs.model,
      promptVersion: runs.promptVersion,
      schemaVersion: runs.schemaVersion,
      errorCode: runs.errorCode,
      errorMessage: runs.errorMessage,
      diagnostics: runs.diagnostics,
      warnings: sql<string[]>`coalesce(${runs.parsed} -> 'warnings', '[]'::jsonb)`,
      startedAt: runs.startedAt,
      finishedAt: runs.finishedAt,
    })
    .from(runs)
    .where(and(eq(runs.workspaceId, workspaceId), eq(runs.documentVersionId, version.id)))
    .orderBy(desc(runs.finishedAt));
  const [activeJob] = await db
    .select({ id: jobs.id, status: jobs.status, attempts: jobs.attempts, maxAttempts: jobs.maxAttempts, lastError: jobs.lastError, runAfter: jobs.runAfter })
    .from(jobs)
    .where(and(eq(jobs.documentVersionId, version.id), inArray(jobs.status, ["queued", "running"])));
  const [offer] = version.currentRunId
    ? await db.select().from(offers).where(and(eq(offers.workspaceId, workspaceId), eq(offers.runId, version.currentRunId)))
    : [];
  const lineItems = offer
    ? await db.select().from(items).where(and(eq(items.workspaceId, workspaceId), eq(items.offerId, offer.id))).orderBy(asc(items.position))
    : [];
  const review = (await reviewOverlay(db, workspaceId, [{ versionId: version.id, runId: version.currentRunId }])).get(version.id);
  return {
    terms: version.currentRunId ? await loadTerms(db, workspaceId, [{ runId: version.currentRunId, documentVersionId: version.id, documentId, supplierId: doc.supplierId }]) : [],
    termHistory: await termHistory(db, workspaceId, version.id),
    document: doc,
    version: { ...version, status: doc.status },
    runs: runList,
    activeJob: activeJob ?? null,
    offer: offer ?? null,
    items: lineItems,
    reviewed: review?.records ?? [],
    reviewHistory: review?.history ?? [],
    reviewRevision: review?.revision ?? 0,
  };
}

/**
 * Queues a fresh extraction run for the latest version. Earlier runs are
 * kept; the new one becomes current only when it finishes. The partial unique
 * index makes a second concurrent request fail instead of double-processing.
 */
export async function reprocessDocument(workspaceId: string, documentId: string) {
  const detail = await getDocumentDetail(workspaceId, documentId);
  if (!detail) throw new RequestError(404, "Dokument neexistuje.");
  if (detail.activeJob) throw new RequestError(409, "Dokument se už zpracovává.");
  await assertQueueRoom(workspaceId);
  try {
    await getDb().transaction(async (tx) => {
      await tx.insert(jobs).values({ workspaceId, documentVersionId: detail.version.id });
      await tx
        .update(versions)
        .set({ status: "queued", queuedAt: new Date(), errorCode: null, errorMessage: null })
        .where(eq(versions.id, detail.version.id));
    });
  } catch (error) {
    if (pgCode(error) === "23505") throw new RequestError(409, "Dokument se už zpracovává.");
    throw error;
  }
}

/**
 * Soft delete: the document disappears from listings, retrieval, matching sources
 * and new comparisons. Rows, runs, reviews and the stored original are kept for
 * audit; saved comparisons keep their snapshot. Refused while processing.
 */
export async function deleteDocument(workspaceId: string, documentId: string) {
  const detail = await getDocumentDetail(workspaceId, documentId);
  if (!detail) throw new RequestError(404, "Dokument neexistuje.");
  if (detail.activeJob) throw new RequestError(409, "Dokument se právě zpracovává. Smažte ho po dokončení.");
  await getDb().transaction(async (tx) => {
    await tx.update(documents).set({ deletedAt: new Date() }).where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, documentId), isNull(documents.deletedAt)));
    await tx.update(projects).set({ updatedAt: new Date() }).where(and(eq(projects.id, detail.document.projectId), eq(projects.workspaceId, workspaceId)));
    await enqueueMatching(tx, workspaceId, detail.document.projectId);
  });
}

export async function getDocumentFile(workspaceId: string, documentId: string, storage: ObjectStorage = storageFromEnv()) {
  if (!isUuid(documentId)) return null;
  const [row] = await getDb()
    .select({ filename: documents.filename, storageKey: versions.storageKey, contentType: versions.contentType })
    .from(documents)
    .innerJoin(versions, eq(versions.documentId, documents.id))
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, documentId), isNull(documents.deletedAt)))
    .orderBy(desc(versions.version))
    .limit(1);
  if (!row) return null;
  return { ...row, bytes: await storage.get(row.storageKey) };
}
