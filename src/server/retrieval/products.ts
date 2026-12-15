import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AiCallRecord } from "../ai/client.ts";
import type { Embedder } from "../ai/embeddings.ts";
import { schema, type Db } from "../db/client.ts";

/**
 * Candidate retrieval over supplier products, one channel per mechanism, all
 * in PostgreSQL and all filtered by workspace inside the SQL (never a
 * post-filter). Channels only propose candidates; identity is decided by the
 * matching engine and by people.
 */

const { supplierProducts: sp, productEmbeddings: pe } = schema;
type Reader = Pick<Db, "select" | "execute">;
export type Channel = "identifier" | "lexical" | "semantic";
export interface Hit { supplierProductId: string; score: number }
export interface Query {
  workspaceId: string;
  /** Candidates from the query's own supplier are excluded. */
  supplierId: string;
  /** Excluded (the query itself). */
  supplierProductId?: string;
  normalizedText: string;
  keys: string[];
  /** Structured filter: a cable is never a breaker. "other" filters nothing. */
  category: string;
  embedding?: number[] | null;
  modelKey?: string | null;
  requireCurrentSource?: boolean;
}

/** A catalog row can outlive its source for audit and historical comparisons. */
export const currentProductSource = sql`exists (
  select 1 from documents d join document_versions v on v.document_id=d.id and v.workspace_id=d.workspace_id
  join extracted_offers o on o.run_id=v.current_run_id and o.workspace_id=d.workspace_id
    and o.document_version_id=v.id and o.supplier_id=d.supplier_id and o.project_id=d.project_id
  join extracted_line_items i on i.offer_id=o.id and i.workspace_id=d.workspace_id
  where d.workspace_id=${sp.workspaceId} and d.supplier_id=${sp.supplierId} and d.deleted_at is null
    and d.id::text=${sp.source}->>'documentId' and v.id::text=${sp.source}->>'versionId'
    and v.current_run_id::text=${sp.source}->>'runId' and i.source_row_id=${sp.source}->>'sourceRowId'
    and not exists(select 1 from document_versions newer
      where newer.workspace_id=d.workspace_id and newer.document_id=d.id and newer.version>v.version)
)`;

const scope = (q: Query) => and(
  eq(sp.workspaceId, q.workspaceId),
  q.requireCurrentSource ? currentProductSource : undefined,
  sql`${sp.supplierId} <> ${q.supplierId}`,
  q.supplierProductId ? sql`${sp.id} <> ${q.supplierProductId}` : undefined,
  q.category === "other" ? undefined : sql`${sp.category} in (${q.category}, 'other')`,
);

/** Exact GTIN or manufacturer+part-number keys (engine.normalizeProduct). */
export async function identifierChannel(db: Reader, q: Query, k: number): Promise<Hit[]> {
  if (!q.keys.length) return [];
  const rows = await db.select({ id: sp.id }).from(sp)
    .where(and(scope(q), sql`${sp.normalized} -> 'keys' ?| array[${sql.join(q.keys.map((key) => sql`${key}`), sql`, `)}]::text[]`))
    .orderBy(sp.id).limit(k);
  return rows.map((r) => ({ supplierProductId: r.id, score: 1 }));
}

/** pg_trgm similarity on normalized text (diacritics folded, units and separators normalized). */
export async function lexicalChannel(db: Reader, q: Query, k: number): Promise<Hit[]> {
  const similarity = sql<number>`similarity(${sp.normalizedText}, ${q.normalizedText})`;
  const rows = await db.select({ id: sp.id, score: similarity }).from(sp)
    .where(and(scope(q), sql`${similarity} > 0.1`))
    .orderBy(sql`${similarity} desc`, sp.id).limit(k);
  return rows.map((r) => ({ supplierProductId: r.id, score: Number(r.score) }));
}

/** pgvector cosine similarity, only against vectors of the same embedding model. Exact (no ANN index). */
export async function semanticChannel(db: Reader, q: Query, k: number): Promise<Hit[]> {
  if (!q.embedding || !q.modelKey) return [];
  const vector = `[${q.embedding.join(",")}]`;
  const distance = sql<number>`${pe.embedding} <=> ${vector}::vector`;
  // shortcut: exact KNN scan per workspace and model; add a per-model HNSW expression index past ~50k products per workspace.
  const rows = await db.select({ id: sp.id, distance }).from(pe).innerJoin(sp, eq(sp.id, pe.supplierProductId))
    .where(and(scope(q), eq(pe.workspaceId, q.workspaceId), eq(pe.modelKey, q.modelKey), eq(pe.dimensions, q.embedding.length)))
    .orderBy(distance, sp.id).limit(k);
  return rows.map((r) => ({ supplierProductId: r.id, score: 1 - Number(r.distance) }));
}

export interface Ranked { supplierProductId: string; fused: number; ranks: Partial<Record<Channel, number>>; scores: Partial<Record<Channel, number>> }

/**
 * Identifier hits first (exact evidence is never diluted by fusion), then
 * reciprocal rank fusion (k = 60) over the remaining channels.
 */
export function fuse(lists: Partial<Record<Channel, Hit[]>>, k = 60): Ranked[] {
  const byId = new Map<string, Ranked>();
  for (const [channel, hits] of Object.entries(lists) as [Channel, Hit[]][])
    hits.forEach((hit, index) => {
      const entry = byId.get(hit.supplierProductId) ?? { supplierProductId: hit.supplierProductId, fused: 0, ranks: {}, scores: {} };
      entry.ranks[channel] = index + 1;
      entry.scores[channel] = hit.score;
      if (channel !== "identifier") entry.fused += 1 / (k + index + 1);
      byId.set(hit.supplierProductId, entry);
    });
  return [...byId.values()].sort((a, b) => Number(!!b.ranks.identifier) - Number(!!a.ranks.identifier) || b.fused - a.fused || a.supplierProductId.localeCompare(b.supplierProductId));
}

export async function retrieve(db: Reader, q: Query, k: number, channels: Record<Channel, boolean>) {
  const lists: Partial<Record<Channel, Hit[]>> = {};
  if (channels.identifier) lists.identifier = await identifierChannel(db, q, k);
  if (channels.lexical) lists.lexical = await lexicalChannel(db, q, k);
  if (channels.semantic) lists.semantic = await semanticChannel(db, q, k);
  return fuse(lists);
}

export const inputHash = (representationVersion: string, text: string) => createHash("sha256").update(`${representationVersion}\n${text}`).digest("hex");

/**
 * Embeds supplier products whose vector for this model is missing or was made
 * from different text. Idempotent: unchanged products are skipped by hash.
 * Vectors are written per batch, so a failure keeps the batches already done.
 */
export async function indexEmbeddings(db: Db, embedder: Embedder, workspaceId: string, options: { limit?: number; batch?: number; signal?: AbortSignal; calls?: AiCallRecord[]; ids?: string[] } = {}) {
  const started = performance.now();
  const rows = await db.select({ id: sp.id, text: sp.representation, version: sp.representationVersion, hash: pe.inputHash })
    .from(sp).leftJoin(pe, and(eq(pe.supplierProductId, sp.id), eq(pe.modelKey, embedder.key)))
    .where(and(eq(sp.workspaceId, workspaceId), options.ids ? inArray(sp.id, options.ids) : undefined))
    .orderBy(sp.id);
  const stale = rows.filter((r) => r.hash !== inputHash(r.version, r.text)).slice(0, options.limit ?? Infinity);
  const batch = options.batch ?? 64;
  for (let i = 0; i < stale.length; i += batch) {
    const part = stale.slice(i, i + batch);
    const vectors = await embedder.embed(part.map((r) => r.text), { signal: options.signal, calls: options.calls });
    await db.insert(pe)
      .values(part.map((r, j) => ({ supplierProductId: r.id, workspaceId, modelKey: embedder.key, dimensions: embedder.dimensions, inputHash: inputHash(r.version, r.text), embedding: vectors[j] })))
      .onConflictDoUpdate({ target: [pe.supplierProductId, pe.modelKey], set: { inputHash: sql`excluded.input_hash`, embedding: sql`excluded.embedding`, dimensions: sql`excluded.dimensions`, embeddedAt: sql`now()` } });
  }
  return { embedded: stale.length, skipped: rows.length - stale.length, ms: Math.round(performance.now() - started) };
}

export async function queryEmbedding(embedder: Embedder, text: string, calls?: AiCallRecord[], signal?: AbortSignal) {
  const [vector] = await embedder.embed([text], { calls, signal });
  return vector;
}
