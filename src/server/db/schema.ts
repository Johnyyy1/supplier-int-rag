import { sql } from "drizzle-orm";
import {
  customType,
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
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

/**
 * A workspace is the tenant: one customer organization. Better Auth's
 * organization model is mapped onto this table (src/server/auth/config.ts), so
 * an organization id is a workspace id and `workspace_id` stays the one tenant
 * key everywhere. Control-plane table: no row-level security (docs/tenancy.md).
 */
export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  /** Unique handle required by the organization model; existing rows get their id. */
  slug: text("slug").notNull().unique().default(sql`gen_random_uuid()::text`),
  logo: text("logo"),
  metadata: text("metadata"),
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
    /** Soft delete: the row and its history stay for audit; listings, retrieval and comparisons skip it. */
    deletedAt: ts("deleted_at"),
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

/**
 * Matching job queue and audit record, one row per run. At most one queued run
 * per project; workers claim with SKIP LOCKED (see server/matching/jobs.ts).
 */
export const matchingRuns = pgTable("matching_runs", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  status: text("status", { enum: ["queued", "running", "succeeded", "failed"] }).notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  /** Hash of the source records the run was computed from; a mismatch at commit discards the result. */
  fingerprint: text("fingerprint"),
  revision: integer("revision").notNull().default(0),
  policy: text("policy").notNull(),
  topK: integer("top_k").notNull().default(10),
  /** 2307b7c runs: full result snapshot. Later runs: diagnostics only; results live in match_candidates. */
  result: jsonb("result").$type<Record<string, unknown>>(),
  runAfter: ts("run_after").notNull().defaultNow(),
  lockedAt: ts("locked_at"),
  lockedBy: text("locked_by"),
  lastError: text("last_error"),
  /** Last supplier product id processed; a run handles one bounded batch and queues the rest. */
  cursor: uuid("cursor"),
  createdAt: createdAt(),
  finishedAt: ts("finished_at"),
}, (t) => [
  index("matching_runs_project_idx").on(t.workspaceId, t.projectId),
  uniqueIndex("matching_runs_queued_uq").on(t.projectId).where(sql`${t.status} = 'queued'`),
  index("matching_runs_claim_idx").on(t.status, t.runAfter),
]);
export const matchingEvents = pgTable('matching_events', {
  sequence: bigserial('sequence',{mode:'number'}).notNull(), id:id(),
  workspaceId: uuid('workspace_id').notNull().references(()=>workspaces.id),
  runId: uuid('run_id').notNull().references(()=>matchingRuns.id),
  proposalId: text('proposal_id').notNull(),
  action:text('action',{enum:['confirm','reject','unresolved']}).notNull(),
  reason:text('reason').notNull(), actor:text('actor').notNull(), createdAt:createdAt(),
},t=>[index('matching_events_run_idx').on(t.workspaceId,t.runId)]);

// --- Product identity (Milestone 2) ---------------------------------------
// A canonical product is what something *is*; a supplier product is how one
// supplier lists it; an offer line (extracted_line_items of the current run)
// is a price for it at one moment. Embeddings and candidates are derived data.

export const products = pgTable("products", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  category: text("category").notNull(),
  manufacturer: text("manufacturer"),
  mpn: text("mpn"),
  gtin: text("gtin"),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
}, (t) => [index("products_workspace_idx").on(t.workspaceId)]);

export const MATCH_STATUSES = ["unmatched", "pending", "auto_linked", "confirmed", "distinct"] as const;
export const supplierProducts = pgTable("supplier_products", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  /** sha256 of supplier + normalized identity fields (engine.identityKey). Changed identity = new row. */
  identityKey: text("identity_key").notNull(),
  representationVersion: text("representation_version").notNull(),
  description: text("description").notNull(),
  manufacturer: text("manufacturer"),
  mpn: text("mpn"),
  gtin: text("gtin"),
  supplierCode: text("supplier_code"),
  normalizedText: text("normalized_text").notNull(),
  /** Text embedded for semantic retrieval; never contains prices. */
  representation: text("representation").notNull(),
  category: text("category").notNull(),
  /** engine.NormalizedProduct: attributes with trust flags and exact-match keys. */
  normalized: jsonb("normalized").$type<import("../../lib/matching/engine.ts").NormalizedProduct>().notNull(),
  /** Latest offer line this product was seen in: document, version, run and source row. */
  source: jsonb("source").$type<{ projectId: string; documentId: string; versionId: string; runId: string; sourceRowId: string }>().notNull(),
  productId: uuid("product_id").references(() => products.id),
  matchStatus: text("match_status", { enum: MATCH_STATUSES }).notNull().default("unmatched"),
  matchPolicy: text("match_policy"),
  matchedBy: text("matched_by"),
  matchedAt: ts("matched_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("supplier_products_identity_uq").on(t.workspaceId, t.supplierId, t.identityKey),
  index("supplier_products_product_idx").on(t.productId),
  index("supplier_products_gtin_idx").on(t.workspaceId, t.gtin),
  index("supplier_products_trgm_idx").using("gin", sql`${t.normalizedText} gin_trgm_ops`),
  index("supplier_products_keys_idx").using("gin", sql`(${t.normalized} -> 'keys')`),
]);

/** Retrieval output for the latest run that evaluated a supplier product. Replaced, not appended. */
export const matchCandidates = pgTable("match_candidates", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  runId: uuid("run_id").notNull().references(() => matchingRuns.id),
  supplierProductId: uuid("supplier_product_id").notNull().references(() => supplierProducts.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  rank: integer("rank").notNull(),
  /** Per-channel ranks and scores (identifier, lexical, semantic, fused). Similarity is never evidence of identity. */
  channels: jsonb("channels").$type<Record<string, number | null>>().notNull(),
  verdict: text("verdict", { enum: ["verified", "needs_review", "incompatible"] }).notNull(),
  comparisons: jsonb("comparisons").$type<import("../../lib/matching/engine.ts").Comparison[]>().notNull(),
  explanation: text("explanation").notNull(),
  policy: text("policy").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("match_candidates_uq").on(t.supplierProductId, t.productId), index("match_candidates_run_idx").on(t.runId)]);

/** Append-only audit of every identity decision, automatic or human. */
export const matchDecisions = pgTable("match_decisions", {
  sequence: bigserial("sequence", { mode: "number" }).notNull(),
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  supplierProductId: uuid("supplier_product_id").notNull().references(() => supplierProducts.id),
  productId: uuid("product_id").references(() => products.id),
  action: text("action", { enum: ["auto_link", "confirm", "reject", "distinct", "reopen"] }).notNull(),
  reason: text("reason").notNull(),
  actor: text("actor").notNull(),
  policy: text("policy").notNull(),
  /** Comparisons and channel ranks the decision was made on. */
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
  runId: uuid("run_id").references(() => matchingRuns.id),
  createdAt: createdAt(),
}, (t) => [index("match_decisions_product_idx").on(t.workspaceId, t.supplierProductId)]);

/** pgvector column without a fixed dimension: one table serves several embedding models; each row's dimension is checked against its model. */
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => `[${value.join(",")}]`,
  fromDriver: (value) => JSON.parse(value),
});

/**
 * Derived retrieval artifact, never an identity. One row per supplier product
 * and embedding model (`model_key` = provider:model:dimensions). Vectors of
 * different models are never compared. `input_hash` makes indexing idempotent.
 */
export const productEmbeddings = pgTable("product_embeddings", {
  supplierProductId: uuid("supplier_product_id").notNull().references(() => supplierProducts.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  modelKey: text("model_key").notNull(),
  dimensions: integer("dimensions").notNull(),
  inputHash: text("input_hash").notNull(),
  embedding: vector("embedding").notNull(),
  embeddedAt: ts("embedded_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.supplierProductId, t.modelKey] }),
  index("product_embeddings_model_idx").on(t.workspaceId, t.modelKey),
  check("product_embeddings_dims", sql`vector_dims(${t.embedding}) = ${t.dimensions}`),
]);

// --- Procurement decisions (Milestone 2.1) ----------------------------------
// A request is edited by appending immutable versions; a comparison stores the
// exact engine input and result, so it never changes when offers change later.

export const REQUEST_STATUSES = ["draft", "ready", "archived"] as const;
export const procurementRequests = pgTable("procurement_requests", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  name: text("name").notNull(),
  status: text("status", { enum: REQUEST_STATUSES }).notNull().default("draft"),
  /** Latest version number; edits append a version and bump it under a row lock. */
  currentVersion: integer("current_version").notNull().default(1),
  duplicatedFrom: uuid("duplicated_from"),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
}, (t) => [index("procurement_requests_project_idx").on(t.workspaceId, t.projectId)]);

export const procurementRequestVersions = pgTable("procurement_request_versions", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  requestId: uuid("request_id").notNull().references(() => procurementRequests.id),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  payload: jsonb("payload").$type<import("../../lib/procurement/terms.ts").RequestPayload>().notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("procurement_request_versions_uq").on(t.requestId, t.version)]);

/** Order-level and line-level commercial terms a reviewer recorded for one offer document. Append-only; the latest row applies. */
export const offerTerms = pgTable("offer_terms", {
  sequence: bigserial("sequence", { mode: "number" }).notNull(),
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
  terms: jsonb("terms").$type<import("../procurement/offer-terms.ts").OfferTermsPayload>().notNull(),
  note: text("note").notNull(),
  actor: text("actor").notNull(),
  createdAt: createdAt(),
}, (t) => [index("offer_terms_version_idx").on(t.workspaceId, t.documentVersionId)]);

export const procurementComparisons = pgTable("procurement_comparisons", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  requestId: uuid("request_id").notNull().references(() => procurementRequests.id),
  requestVersionId: uuid("request_version_id").notNull().references(() => procurementRequestVersions.id),
  /** sha256 of the canonical engine input; the same input on the same request version is computed once. */
  inputHash: text("input_hash").notNull(),
  policy: text("policy").notNull(),
  solverVersion: text("solver_version").notNull(),
  status: text("status"),
  verification: text("verification"),
  input: jsonb("input").$type<import("../../lib/procurement/terms.ts").EngineInput>().notNull(),
  result: jsonb("result").$type<import("../../lib/procurement/terms.ts").ComparisonResult>().notNull(),
  /** Timings and sizes; not part of the reproducible result. */
  diagnostics: jsonb("diagnostics").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("procurement_comparisons_input_uq").on(t.workspaceId, t.requestVersionId, t.inputHash),
  index("procurement_comparisons_request_idx").on(t.workspaceId, t.requestId),
]);

// --- Commercial terms and document retrieval (Milestone 2.2) ----------------
// Proposals belong to an extraction run and are never edited. Review decisions
// are appended per document version and term key, and bind to the proposal's
// `basis` hash: a reprocessed, unchanged term keeps its decision; a changed one
// goes back to review. Chunks are derived data, rebuilt with every run.

/** Commercial terms proposed by one extraction run, with their source evidence. */
export const commercialTerms = pgTable("commercial_terms", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
  runId: uuid("run_id").notNull().references(() => extractionRuns.id, { onDelete: "cascade" }),
  /** Stable across re-extraction of the same version (rows, type, ordinal). */
  key: text("key").notNull(),
  type: text("type").notNull(),
  /** sha256 of type, value and evidence. A review applies only while it is unchanged. */
  basis: text("basis").notNull(),
  proposal: jsonb("proposal").$type<import("../../lib/commercial/terms.ts").TermProposal>().notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("commercial_terms_run_key_uq").on(t.runId, t.key),
  index("commercial_terms_version_idx").on(t.workspaceId, t.documentVersionId),
]);

/** Append-only review of commercial terms: approve, correct (with the corrected value), reject, reopen. */
export const commercialTermEvents = pgTable("commercial_term_events", {
  sequence: bigserial("sequence", { mode: "number" }).notNull(),
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
  termKey: text("term_key").notNull(),
  /** Basis of the proposal the reviewer saw. */
  basis: text("basis").notNull(),
  action: text("action", { enum: ["approve", "correct", "reject", "reopen"] }).notNull(),
  value: jsonb("value").$type<import("../../lib/commercial/terms.ts").TermValue>(),
  note: text("note").notNull().default(""),
  actor: text("actor").notNull(),
  createdAt: createdAt(),
}, (t) => [index("commercial_term_events_version_idx").on(t.workspaceId, t.documentVersionId, t.termKey)]);

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** Structure-aware chunks of one run's document representation, for lexical and semantic retrieval. */
export const documentChunks = pgTable("document_chunks", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  documentId: uuid("document_id").notNull().references(() => documents.id),
  documentVersionId: uuid("document_version_id").notNull().references(() => documentVersions.id),
  runId: uuid("run_id").notNull().references(() => extractionRuns.id, { onDelete: "cascade" }),
  /** sha256 of chunker version and source rows: the same passage keeps its key across reprocessing. */
  chunkKey: text("chunk_key").notNull(),
  ordinal: integer("ordinal").notNull(),
  kind: text("kind", { enum: ["text", "table", "key_value"] }).notNull(),
  section: text("section").notNull(),
  heading: text("heading"),
  text: text("text").notNull(),
  /** Lowercase, diacritics removed; the full-text vector is built from it. */
  normalized: text("normalized").notNull(),
  search: tsvector("search").generatedAlwaysAs(sql`to_tsvector('simple'::regconfig, "normalized")`),
  identifiers: text("identifiers").array().notNull(),
  /** Commercial term types proposed from this chunk's rows (metadata filter). */
  termTypes: text("term_types").array().notNull(),
  refs: jsonb("refs").$type<{ rowId: string; cellIds: string[]; locator: string }[]>().notNull(),
  /** sha256 of the text; embeddings are keyed by it, so identical passages are embedded once per workspace. */
  contentHash: text("content_hash").notNull(),
  chunkerVersion: text("chunker_version").notNull(),
  representationVersion: text("representation_version").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("document_chunks_run_key_uq").on(t.runId, t.chunkKey),
  index("document_chunks_version_idx").on(t.workspaceId, t.documentVersionId),
  index("document_chunks_hash_idx").on(t.workspaceId, t.contentHash),
  index("document_chunks_search_idx").using("gin", t.search),
  index("document_chunks_identifiers_idx").using("gin", t.identifiers),
]);

/** Chunk embeddings by content hash and model, within one workspace. Never compared across models. */
export const documentChunkEmbeddings = pgTable("document_chunk_embeddings", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  contentHash: text("content_hash").notNull(),
  modelKey: text("model_key").notNull(),
  dimensions: integer("dimensions").notNull(),
  embedding: vector("embedding").notNull(),
  embeddedAt: ts("embedded_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.workspaceId, t.modelKey, t.contentHash] }),
  check("document_chunk_embeddings_dims", sql`vector_dims(${t.embedding}) = ${t.dimensions}`),
]);

// --- Procurement Copilot (Milestone 4) -----------------------------------------
// A conversation belongs to one user in one workspace; every read filters on
// both. Messages keep the verified answer and the entity references a follow-up
// may resolve (comparison ids, the supplier order a table showed), never as
// authoritative facts: a new question re-runs the tools. Per-turn metrics hold
// ids, counts, timings and cost only, no conversation text.

export const COPILOT_MESSAGE_STATUSES = ["complete", "cancelled", "failed"] as const;
export const copilotConversations = pgTable("copilot_conversations", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  ownerId: text("owner_id").notNull(),
  projectId: uuid("project_id").references(() => projects.id),
  title: text("title").notNull(),
  /** Pinned scope resolved and authorized at creation: request, comparison or document ids. */
  context: jsonb("context").$type<{ requestId?: string; comparisonId?: string; documentId?: string }>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  deletedAt: ts("deleted_at"),
}, (t) => [index("copilot_conversations_owner_idx").on(t.workspaceId, t.ownerId, t.updatedAt)]);

export const copilotMessages = pgTable("copilot_messages", {
  sequence: bigserial("sequence", { mode: "number" }).notNull(),
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  conversationId: uuid("conversation_id").notNull().references(() => copilotConversations.id),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  /** The question, or the assistant's verified summary as plain text. */
  content: text("content").notNull(),
  status: text("status", { enum: COPILOT_MESSAGE_STATUSES }).notNull().default("complete"),
  answer: jsonb("answer").$type<Record<string, unknown>>(),
  /** Entity references for follow-up resolution (not authoritative). */
  memory: jsonb("memory").$type<Record<string, unknown>>(),
  traceId: uuid("trace_id"),
  metrics: jsonb("metrics").$type<Record<string, unknown>>(),
  /** Client idempotency key of the turn: a retried request replays the stored answer instead of paying again. */
  requestKey: text("request_key"),
  createdAt: createdAt(),
}, (t) => [
  index("copilot_messages_conversation_idx").on(t.workspaceId, t.conversationId, t.sequence),
  uniqueIndex("copilot_messages_request_key_uq").on(t.conversationId, t.role, t.requestKey).where(sql`${t.requestKey} is not null`),
  check("copilot_messages_role_check", sql`${t.role} in ('user','assistant')`),
  check("copilot_messages_status_check", sql`${t.status} in ('complete','cancelled','failed')`),
]);

// --- M5.1 identity and memberships (Better Auth, docs/authentication.md) -------
// Field names follow Better Auth's models; columns are snake_case. These are
// control-plane tables read before a tenant is known, so they carry no
// row-level security; the app role reaches them only through Better Auth and
// src/server/auth/session.ts.

export const authUsers = pgTable("auth_users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const authSessions = pgTable("auth_sessions", {
  id: id(),
  /** Only a hash would be better; Better Auth stores the signed cookie's token. Never logged or exposed. */
  token: text("token").notNull().unique(),
  userId: uuid("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  activeWorkspaceId: uuid("active_workspace_id").references(() => workspaces.id, { onDelete: "set null" }),
  expiresAt: ts("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("auth_sessions_user_idx").on(t.userId)]);

export const authAccounts = pgTable("auth_accounts", {
  id: id(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: uuid("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
  /** scrypt hash written by Better Auth for email and password accounts. */
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("auth_accounts_user_idx").on(t.userId)]);

export const authVerifications = pgTable("auth_verifications", {
  id: id(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("auth_verifications_identifier_idx").on(t.identifier)]);

/** Fixed-window counters shared by every app instance: Better Auth's and the app's (keys prefixed "app:"). */
export const authRateLimits = pgTable("auth_rate_limits", {
  id: id(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const WORKSPACE_ROLES = ["owner", "admin", "analyst", "viewer"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const workspaceMembers = pgTable("workspace_members", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  userId: uuid("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("workspace_members_uq").on(t.workspaceId, t.userId),
  index("workspace_members_user_idx").on(t.userId),
  check("workspace_members_role_check", sql`${t.role} in ('owner','admin','analyst','viewer')`),
]);

export const workspaceInvitations = pgTable("workspace_invitations", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  email: text("email").notNull(),
  role: text("role").notNull(),
  status: text("status").notNull(),
  inviterId: uuid("inviter_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("workspace_invitations_workspace_idx").on(t.workspaceId),
  index("workspace_invitations_email_idx").on(t.email),
  check("workspace_invitations_role_check", sql`${t.role} in ('owner','admin','analyst','viewer')`),
]);

// --- M5.1 Copilot turn leases (src/server/copilot/lease.ts) -------------------
// One row per conversation with a running answer, shared by all app instances.
// The token fences a stale holder: only the current token may commit.

export const copilotTurnLeases = pgTable("copilot_turn_leases", {
  conversationId: uuid("conversation_id").primaryKey().references(() => copilotConversations.id),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  ownerId: text("owner_id").notNull(),
  requestKey: text("request_key").notNull(),
  token: uuid("token").notNull(),
  holder: text("holder").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
}, (t) => [index("copilot_turn_leases_owner_idx").on(t.workspaceId, t.ownerId)]);
