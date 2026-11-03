import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "./db/client.ts";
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
const { extractedOffers: offers, extractedLineItems: items } = schema;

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
    offers: projectOffers.map((offer) => ({
      ...offer,
      documentId: docs.find((d) => d.currentRunId === offer.runId)?.id ?? null,
      supplierName: docs.find((d) => d.currentRunId === offer.runId)?.supplierName ?? null,
    })),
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

  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const [duplicate] = await db
    .select({ id: documents.id, filename: documents.filename })
    .from(versions)
    .innerJoin(documents, eq(documents.id, versions.documentId))
    .where(and(eq(versions.workspaceId, workspaceId), eq(versions.sha256, sha256), eq(documents.projectId, project.id)));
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
export async function listDocuments(workspaceId: string, filter: { projectId?: string; documentId?: string } = {}) {
  const latest = sql`${versions.version} = (select max(v2.version) from ${versions} v2 where v2.document_id = ${documents.id})`;
  return getDb()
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
        filter.projectId ? eq(documents.projectId, filter.projectId) : undefined,
        filter.documentId ? eq(documents.id, filter.documentId) : undefined,
      ),
    )
    .orderBy(desc(documents.createdAt));
}

export async function getDocumentDetail(workspaceId: string, documentId: string) {
  if (!isUuid(documentId)) return null;
  const db = getDb();
  const [doc] = await listDocuments(workspaceId, { documentId });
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
  return { document: doc, version, runs: runList, activeJob: activeJob ?? null, offer: offer ?? null, items: lineItems };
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
  try {
    await getDb().transaction(async (tx) => {
      await tx.insert(jobs).values({ workspaceId, documentVersionId: detail.version.id });
      await tx
        .update(versions)
        .set({ status: "queued", queuedAt: new Date(), errorCode: null, errorMessage: null })
        .where(eq(versions.id, detail.version.id));
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new RequestError(409, "Dokument se už zpracovává.");
    throw error;
  }
}

export async function getDocumentFile(workspaceId: string, documentId: string, storage: ObjectStorage = storageFromEnv()) {
  if (!isUuid(documentId)) return null;
  const [row] = await getDb()
    .select({ filename: documents.filename, storageKey: versions.storageKey, contentType: versions.contentType })
    .from(documents)
    .innerJoin(versions, eq(versions.documentId, documents.id))
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, documentId)))
    .orderBy(desc(versions.version))
    .limit(1);
  if (!row) return null;
  return { ...row, bytes: await storage.get(row.storageKey) };
}
