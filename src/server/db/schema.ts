import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { FieldEvidence, Issue } from "../pipeline/types.ts";
import type { ParsedDocument } from "../pipeline/types.ts";

/**
 * Real, persisted data. Synthetic demo fixtures never live here, so a migration
 * or reprocessing run cannot overwrite them. Every row carries `workspace_id`
 * and every query filters on it (tenant isolation).
 */

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 20, scale: 6 });

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const projects = pgTable(
  "projects",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    name: text("name").notNull(),
    baseCurrency: text("base_currency").notNull(),
    description: text("description").notNull().default(""),
    requestedItems: text("requested_items").notNull().default(""),
    deliveryDeadline: date("delivery_deadline"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("projects_workspace_idx").on(t.workspaceId)],
);

export const suppliers = pgTable(
  "suppliers",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    name: text("name").notNull(),
    /** Lowercase, diacritics removed: one identity per supplier per workspace. */
    normalizedName: text("normalized_name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("suppliers_workspace_name_uq").on(t.workspaceId, t.normalizedName)],
);

export const documents = pgTable(
  "documents",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    projectId: uuid("project_id").notNull().references(() => projects.id),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    filename: text("filename").notNull(),
    format: text("format", { enum: ["pdf", "xlsx", "csv"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("documents_workspace_idx").on(t.workspaceId), index("documents_project_idx").on(t.projectId)],
);

export const VERSION_STATUSES = [
  "uploaded",
  "queued",
  "parsing",
  "extracting",
  "completed",
  "needs_review",
  "failed",
] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const documentVersions = pgTable(
  "document_versions",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    documentId: uuid("document_id").notNull().references(() => documents.id),
    version: integer("version").notNull(),
    storageKey: text("storage_key").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    contentType: text("content_type").notNull(),
    status: text("status", { enum: VERSION_STATUSES }).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /** The run whose results are shown. Older runs stay for comparison. */
    currentRunId: uuid("current_run_id"),
    uploadedAt: ts("uploaded_at").notNull().defaultNow(),
    queuedAt: ts("queued_at"),
    parsingStartedAt: ts("parsing_started_at"),
    extractingStartedAt: ts("extracting_started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    uniqueIndex("document_versions_doc_version_uq").on(t.documentId, t.version),
    index("document_versions_sha_idx").on(t.workspaceId, t.sha256),
  ],
);

export const processingJobs = pgTable(
  "processing_jobs",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
    status: text("status", { enum: ["queued", "running", "succeeded", "failed"] }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: ts("run_after").notNull().defaultNow(),
    lockedAt: ts("locked_at"),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    // One active job per document version: duplicate clicks and racing workers cannot double-process.
    uniqueIndex("processing_jobs_active_uq")
      .on(t.documentVersionId)
      .where(sql`${t.status} in ('queued', 'running')`),
    index("processing_jobs_claim_idx").on(t.status, t.runAfter),
  ],
);

export const extractionRuns = pgTable(
  "extraction_runs",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
    jobId: uuid("job_id").notNull().references(() => processingJobs.id),
    status: text("status", { enum: ["completed", "needs_review", "failed"] }).notNull(),
    parser: text("parser").notNull(),
    parserVersion: text("parser_version").notNull(),
    provider: text("provider"),
    model: text("model"),
    promptVersion: text("prompt_version"),
    schemaVersion: text("schema_version"),
    parsed: jsonb("parsed").$type<ParsedDocument>(),
    diagnostics: jsonb("diagnostics").$type<Record<string, unknown>>().notNull().default({}),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    startedAt: ts("started_at").notNull(),
    finishedAt: ts("finished_at").notNull().defaultNow(),
  },
  // A job writes at most one run, even if a crash makes the worker repeat it.
  (t) => [uniqueIndex("extraction_runs_job_uq").on(t.jobId), index("extraction_runs_version_idx").on(t.documentVersionId)],
);

export const extractedOffers = pgTable(
  "extracted_offers",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    runId: uuid("run_id").notNull().references(() => extractionRuns.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
    supplierNameText: text("supplier_name_text"),
    offerDate: date("offer_date"),
    validUntil: date("valid_until"),
    currency: text("currency"),
    pricesIncludeVat: text("prices_include_vat", { enum: ["excl", "incl"] }),
    paymentTerms: text("payment_terms"),
    deliveryTerms: text("delivery_terms"),
    reviewStatus: text("review_status", { enum: ["ok", "needs_review"] }).notNull(),
    issues: jsonb("issues").$type<Issue[]>().notNull().default([]),
    evidence: jsonb("evidence").$type<Record<string, FieldEvidence>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("extracted_offers_run_uq").on(t.runId), index("extracted_offers_project_idx").on(t.projectId)],
);

export const extractedLineItems = pgTable(
  "extracted_line_items",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
    offerId: uuid("offer_id").notNull().references(() => extractedOffers.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** Parsed row the item came from; unique per offer so a retry cannot duplicate rows. */
    sourceRowId: text("source_row_id").notNull(),
    description: text("description"),
    manufacturer: text("manufacturer"),
    mpn: text("mpn"),
    supplierCode: text("supplier_code"),
    ean: text("ean"),
    quantity: money("quantity"),
    unit: text("unit"),
    unitRaw: text("unit_raw"),
    packageSize: money("package_size"),
    packageUnit: text("package_unit"),
    unitPrice: money("unit_price"),
    priceBasisQuantity: money("price_basis_quantity"),
    priceBasisUnit: text("price_basis_unit"),
    /** Derived: unit_price / price_basis_quantity. Never extracted. */
    pricePerBaseUnit: money("price_per_base_unit"),
    totalPrice: money("total_price"),
    currency: text("currency"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
    priceIncludesVat: text("price_includes_vat", { enum: ["excl", "incl"] }),
    minimumOrderQuantity: money("minimum_order_quantity"),
    deliveryTimeText: text("delivery_time_text"),
    deliveryDays: integer("delivery_days"),
    reviewStatus: text("review_status", { enum: ["ok", "needs_review"] }).notNull(),
    issues: jsonb("issues").$type<Issue[]>().notNull().default([]),
    evidence: jsonb("evidence").$type<Record<string, FieldEvidence>>().notNull().default({}),
  },
  (t) => [
    uniqueIndex("extracted_line_items_row_uq").on(t.offerId, t.sourceRowId),
    check("extracted_line_items_quantity_nonneg", sql`${t.quantity} is null or ${t.quantity} >= 0`),
    check("extracted_line_items_price_nonneg", sql`${t.unitPrice} is null or ${t.unitPrice} >= 0`),
  ],
);

/** Append-only decisions. Machine rows and evidence are never edited. */
export const reviewEvents = pgTable("review_events", {
  sequence: bigserial("sequence", {mode: "number"}).notNull(),
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
  runId: uuid("run_id").notNull().references(() => extractionRuns.id),
  target: text("target").notNull(), // offer or stable parsed row id
  field: text("field").notNull(),
  value: text("value"),
  action: text("action", { enum: ["correct", "approve", "select_run"] }).notNull(),
  actor: text("actor").notNull(),
  createdAt: createdAt(),
}, (t) => [index("review_events_version_idx").on(t.documentVersionId)]);

export const matchingRuns = pgTable('matching_runs', {
  id: id(), workspaceId: uuid('workspace_id').notNull().references(()=>workspaces.id),
  projectId: uuid('project_id').notNull().references(()=>projects.id),
  status: text('status', {enum:['queued','succeeded','failed']}).notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  fingerprint: text('fingerprint'), revision: integer('revision').notNull().default(0),
  policy: text('policy').notNull(), topK: integer('top_k').notNull().default(10),
  result: jsonb('result').$type<import('../matching/service.ts').MatchingResult>(),
  createdAt: createdAt(), finishedAt: ts('finished_at'),
}, t=>[index('matching_runs_project_idx').on(t.workspaceId,t.projectId),uniqueIndex('matching_runs_queued_uq').on(t.projectId).where(sql`${t.status} = 'queued'`)]);
export const matchingEvents = pgTable('matching_events', {
  sequence: bigserial('sequence',{mode:'number'}).notNull(), id:id(),
  workspaceId: uuid('workspace_id').notNull().references(()=>workspaces.id),
  runId: uuid('run_id').notNull().references(()=>matchingRuns.id),
  proposalId: text('proposal_id').notNull(),
  action:text('action',{enum:['confirm','reject','unresolved']}).notNull(),
  reason:text('reason').notNull(), actor:text('actor').notNull(), createdAt:createdAt(),
},t=>[index('matching_events_run_idx').on(t.workspaceId,t.runId)]);
