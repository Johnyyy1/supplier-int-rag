import { sql, type SQL } from "drizzle-orm";
import { schema, type Db } from "../db/client.ts";
import type { Embedder } from "../ai/embeddings.ts";
import type { AiCallRecord } from "../ai/client.ts";
import { fold, identifiers } from "../documents/representation.ts";
import { canonicalJson } from "../procurement/comparisons.ts";
import { understandQuery } from "./query.ts";
import { loadTerms } from "../commercial/store.ts";
import { describeRule, isFact, type StoredTerm, type TermStatus, type TermType } from "../../lib/commercial/terms.ts";
import { fuse, queryEmbedding, type Channel } from "./products.ts";

export interface Filters {
  workspaceId: string;
  projectId?: string;
  supplierId?: string;
  documentId?: string;
  documentVersionId?: string;
  /** Trusted authorization decision, separate from the requested version. */
  allowHistorical?: boolean;
  kind?: "table" | "text" | "key_value";
  termType?: TermType;
  reviewStatus?: TermStatus;
  validOn?: string;
}
export type Passage = Pick<
  typeof schema.documentChunks.$inferSelect,
  | "id"
  | "text"
  | "section"
  | "heading"
  | "ordinal"
  | "refs"
  | "contentHash"
  | "documentId"
  | "documentVersionId"
  | "supplierId"
  | "runId"
  | "kind"
  | "termTypes"
>;
export type RetrievalReader = Pick<Db, "execute" | "select">;

export const visibleChunks = (
  q: Filters,
) => sql`document_chunks c join documents d on d.id=c.document_id and d.workspace_id=c.workspace_id and d.deleted_at is null
 join document_versions v on v.document_id=d.id and v.workspace_id=d.workspace_id and v.id=c.document_version_id and v.current_run_id=c.run_id
 ${q.allowHistorical && q.documentVersionId ? sql.empty() : sql`and not exists(select 1 from document_versions newer where newer.workspace_id=d.workspace_id and newer.document_id=d.id and newer.version>v.version)`}
 and c.workspace_id=${q.workspaceId}
 ${q.projectId ? sql`and d.project_id=${q.projectId}` : sql.empty()}
 ${q.supplierId ? sql`and d.supplier_id=${q.supplierId}` : sql.empty()}
 ${q.documentId ? sql`and d.id=${q.documentId}` : sql.empty()}
 ${q.documentVersionId ? sql`and v.id=${q.documentVersionId}` : sql.empty()}
 ${q.kind ? sql`and c.kind=${q.kind}` : sql.empty()}`;

// Bind all predicates to the same term and cited row. Mirror termReview's basis check.
function matchingTerms(q: Filters, types: TermType[] = []) {
  return sql`select t.id from commercial_terms t
 left join lateral (select * from commercial_term_events e where e.workspace_id=t.workspace_id and e.document_version_id=t.document_version_id and e.term_key=t.key order by sequence desc limit 1) e on true
 cross join lateral (select case when e.action is null or e.action='reopen' then 'proposed' when e.basis<>t.basis then 'changed' when e.action='correct' then 'corrected' when e.action='approve' then 'approved' else 'rejected' end as status,
 case when e.action='correct' and e.basis=t.basis then e.value else t.proposal end as effective) r
 where t.workspace_id=c.workspace_id and t.run_id=c.run_id
 and exists(select from jsonb_array_elements(c.refs) ref where (t.proposal->'source'->'rowIds') ? (ref->>'rowId'))
 ${q.termType ? sql`and t.type=${q.termType}` : sql.empty()}
 ${types.length ? sql`and t.type in ${types}` : sql.empty()}
 ${q.reviewStatus ? sql`and r.status=${q.reviewStatus}` : sql.empty()}
 ${q.validOn ? sql`and ${q.validOn}::date between coalesce((effective#>>'{validity,from}')::date,'-infinity') and coalesce((effective#>>'{validity,until}')::date,'infinity')` : sql.empty()}`;
}
export const passageFields = sql`c.id,c.text,c.section,c.heading,c.ordinal,c.refs,c.kind,c.term_types "termTypes",
  c.content_hash "contentHash",c.document_id "documentId",c.document_version_id "documentVersionId",c.run_id "runId",c.supplier_id "supplierId"`;

const vectors = (key: string) =>
  sql`document_chunk_embeddings b on b.workspace_id=c.workspace_id and b.content_hash=c.content_hash and b.model_key=${key}`;
export async function chunkIndexStatus(db: Db, workspaceId: string, key: string) {
  const [row] = await db.execute<{ total: number; indexed: number }>(
    sql`select count(distinct c.content_hash)::int total,count(distinct b.content_hash)::int indexed from ${visibleChunks({ workspaceId })} left join ${vectors(key)}`,
  );
  return { ...row, missing: row.total - row.indexed };
}
export async function indexChunkEmbeddings(
  db: Db,
  embedder: Embedder,
  workspaceId: string,
  options: { documentId?: string; batch?: number; signal?: AbortSignal; calls?: AiCallRecord[] } = {},
) {
  const start = performance.now();
  const batch = options.batch ?? 32;
  if (!Number.isSafeInteger(batch) || batch < 1) throw new Error("Invalid batch size");
  let embedded = 0;
  for (;;) {
    const rows = await db.execute<{ hash: string; text: string }>(
      sql`select distinct on (c.content_hash) c.content_hash hash,c.text from ${visibleChunks({ workspaceId, documentId: options.documentId })} left join ${vectors(embedder.key)} where b.content_hash is null order by c.content_hash limit ${batch}`,
    );
    if (!rows.length) break;
    const values = await embedder.embed(
      rows.map((r) => r.text),
      { calls: options.calls, signal: options.signal },
    );
    const inserted = await db
      .insert(schema.documentChunkEmbeddings)
      .values(
        rows.map((r, i) => ({
          workspaceId,
          contentHash: r.hash,
          modelKey: embedder.key,
          dimensions: embedder.dimensions,
          embedding: values[i],
        })),
      )
      .onConflictDoNothing()
      .returning({ hash: schema.documentChunkEmbeddings.contentHash });
    embedded += inserted.length;
  }
  return { embedded, ms: Math.round(performance.now() - start) };
}

export interface Search extends Filters {
  question: string;
  limit?: number;
  mode?: "lexical" | "semantic" | "hybrid";
  embedder?: Embedder | null;
  calls?: AiCallRecord[];
  lexicalPolicy?: "baseline" | "domain";
  onSearch?: (metrics: { candidates: Partial<Record<Channel, number>>; fallback: boolean; embeddingModel: string | null; ms: number }) => void;
}
export async function searchChunks(db: RetrievalReader, q: Search) {
  const started = performance.now();
  const plan = understandQuery(q.question);
  const text = plan.question.trim();
  const k = q.limit ?? 10;
  if (!Number.isSafeInteger(k) || k < 1 || k > 100) throw new RangeError("Invalid retrieval limit");
  const mode = q.mode ?? (q.embedder ? "hybrid" : "lexical");
  const baseline = q.lexicalPolicy === "baseline";
  let fallback = mode === "hybrid" && !q.embedder;
  if (mode === "semantic" && !q.embedder) throw new Error("Semantic search requires an embedder");
  const filter = q.termType || q.reviewStatus || q.validOn ? sql`and exists(${matchingTerms(q)})` : sql.empty();
  const byId = new Map<string, Passage>();
  const lists: Parameters<typeof fuse>[0] = {};
  async function rank(channel: Channel, score: SQL, where: SQL, join = sql.empty()) {
    const rows = await db.execute<Passage & { score: number }>(
      sql`select ${passageFields},${score} score from ${visibleChunks(q)} ${join} where ${where} ${filter} order by score desc nulls last,c.content_hash,c.id limit ${k * 3}`,
    );
    lists[channel] = rows.map(({ score, ...r }) => {
      byId.set(r.id, r);
      return { supplierProductId: r.id, score: Number(score) };
    });
  }
  if (mode !== "semantic") {
    const keys = baseline ? identifiers(text) : plan.identifiers;
    const conditions: SQL[] = [];
    if (keys.length && (baseline || !plan.exactCode))
      conditions.push(sql`c.identifiers && array[${sql.join(keys.map((key) => sql`${key}`), sql`,`)}]::text[]`);
    if (!baseline && plan.exactCode) {
      const normalized = plan.exactCode.replace(/[-/.]/g, "").toUpperCase();
      conditions.push(sql`c.identifiers @> array[${normalized}]::text[] or c.search @@ plainto_tsquery('simple', ${plan.exactCode})`);
    }
    if (conditions.length) await rank("identifier", sql`1`, sql`(${sql.join(conditions, sql` or `)})`);

    const tokens = baseline ? (fold(text).match(/[a-z0-9]+/g) ?? []).slice(0, 32) : plan.lexicalTokens;
    const literal = tokens.map((token) => token + (!baseline && /\d/.test(token) ? "" : ":*")).join(" | ");
    const aliases = baseline ? "" : plan.aliases.map((value) => `(${value})`).join(" | ");
    const expression = [literal, aliases].filter(Boolean).join(" | ");
    if (expression && (baseline || !plan.exactCode)) {
      const query = sql`to_tsquery('simple',${expression})`;
      const coverage = aliases ? sql`(c.search @@ to_tsquery('simple', ${aliases}))::int * 2 +` : sql.empty();
      const digits = baseline ? [] : tokens.filter((token) => /^\d+$/.test(token));
      const numeric = digits.length ? sql`(c.search @@ to_tsquery('simple', ${digits.join(" | ")}))::int * 4 +` : sql.empty();
      await rank("lexical", sql`${numeric} ${coverage} ts_rank_cd(c.search,${query})`, sql`c.search @@ ${query}`);
    }
  }
  if (mode !== "lexical" && q.embedder && (baseline || !plan.exactCode || mode === "semantic")) {
    let vector: number[] | undefined;
    try {
      vector = await queryEmbedding(q.embedder, text, q.calls);
    } catch (error) {
      if (mode === "semantic") throw error;
      fallback = true;
    }
    if (vector)
      await rank(
        "semantic",
        sql`1-(b.embedding <=> ${JSON.stringify(vector)}::vector)`,
        sql`b.dimensions=${vector.length}`,
        sql`join ${vectors(q.embedder.key)}`,
      );
  }
  q.onSearch?.({
    candidates: Object.fromEntries(Object.entries(lists).map(([channel, hits]) => [channel, hits.length])),
    fallback, embeddingModel: lists.semantic ? q.embedder!.key : null, ms: performance.now() - started,
  });
  return fuse(lists)
    .slice(0, k)
    .map(({ supplierProductId, fused, ranks, scores }) => ({ ...byId.get(supplierProductId)!, fused, ranks, scores }));
}

export type ConflictKind = "approved" | "provisional" | "approved_vs_provisional";
type ConflictTerm = Pick<StoredTerm, "id" | "supplierId" | "type" | "documentVersionId" | "scope" | "validity" | "rule" | "status">;

/**
 * Commercial conflict policy (M5.1.1). Two terms conflict when they are of the
 * same type, for the same supplier and scope, valid at overlapping times, and
 * their values differ. Approved (or corrected) facts keep their status: a
 * contradiction between two of them is a confirmed conflict (`conflicts`, the
 * engine leaves the value unknown). Unreviewed proposals stay provisional:
 * contradicting each other or an approved fact they are a *possible* conflict
 * that is reported for human review and never decides a value. A proposal
 * whose value is free text is not a material contradiction of anything:
 * differently worded clauses are not conflicts by themselves.
 */
export function findConflicts(terms: ConflictTerm[]) {
  const conflicts: string[][] = [];
  const possible: { kind: ConflictKind; ids: [string, string] }[] = [];
  const live = terms.filter((t) => t.status !== "rejected");
  live.forEach((a, i) => {
    for (const b of live.slice(i + 1)) {
      const overlap = a.supplierId === b.supplierId && a.type === b.type
        && (a.documentVersionId === b.documentVersionId || a.scope.level === "supplier" || b.scope.level === "supplier")
        && (a.scope.level === "supplier" || b.scope.level === "supplier" || canonicalJson(a.scope) === canonicalJson(b.scope))
        && (!a.validity.until || !b.validity.from || a.validity.until >= b.validity.from)
        && (!b.validity.until || !a.validity.from || b.validity.until >= a.validity.from);
      if (!overlap || canonicalJson(a.rule) === canonicalJson(b.rule)) continue;
      const [fa, fb] = [isFact(a.status), isFact(b.status)];
      if (fa && fb) {
        conflicts.push([a.id, b.id]);
        possible.push({ kind: "approved", ids: [a.id, b.id] });
      } else if (a.rule.kind !== "text" && b.rule.kind !== "text")
        // Approved first, so a reader sees which value stays authoritative.
        possible.push({ kind: fa || fb ? "approved_vs_provisional" : "provisional", ids: fb && !fa ? [b.id, a.id] : [a.id, b.id] });
    }
  });
  return { conflicts, possible };
}

export async function retrieveEvidence(db: RetrievalReader, q: Search) {
  const types = q.termType ? [q.termType] : understandQuery(q.question).termTypes;
  const passages = await searchChunks(db, q);
  if (!types.length && !passages.length) return { approved: [], unreviewed: [], conflicts: [], possibleConflicts: [], passages, missing: types, termLimitReached: false };
  const rows = await db.execute<Pick<Passage, "runId" | "documentId" | "documentVersionId" | "supplierId"> & { id: string }>(
    sql`select distinct t.id,c.run_id "runId",c.document_id "documentId",c.document_version_id "documentVersionId",c.supplier_id "supplierId" from ${visibleChunks(q)} cross join lateral (${matchingTerms(q, types)}) t ${types.length ? sql.empty() : sql`where c.id in ${passages.map((p) => p.id)}`} order by t.id limit 101`,
  );
  const selected = rows.slice(0, 100);
  const terms = await loadTerms(db, q.workspaceId, [...new Map(selected.map((r) => [r.runId, r])).values()], selected.map((r) => r.id));
  const approved = terms.filter((t) => isFact(t.status));
  const unreviewed = terms.filter((t) => t.status === "proposed" || t.status === "changed");
  const { conflicts, possible: possibleConflicts } = findConflicts([...approved, ...unreviewed]);
  return { approved, unreviewed, conflicts, possibleConflicts, passages, termLimitReached: rows.length > selected.length, missing: types.filter((type) => !approved.some((t) => t.type === type)) };
}

/** Adjacent chunks in the same section and heading, with the original scope reapplied. */
export async function expandNeighbors(db: RetrievalReader, filters: Filters, seeds: Passage[]) {
  const anchors = seeds.slice(0, 5);
  if (!anchors.length) return [];
  const values = sql.join(anchors.map((p) => sql`(${p.id}::uuid)`), sql`,`);
  return db.execute<Passage>(sql`select distinct ${passageFields} from ${visibleChunks(filters)}
    join document_chunks anchor on anchor.workspace_id=c.workspace_id and anchor.run_id=c.run_id
      and anchor.section=c.section and anchor.heading is not distinct from c.heading
      and c.ordinal between anchor.ordinal-1 and anchor.ordinal+1 and c.ordinal<>anchor.ordinal
    join (values ${values}) picked(id) on picked.id=anchor.id
    order by c.ordinal,c.id limit 10`);
}

export function assembleContext(e: Awaited<ReturnType<typeof retrieveEvidence>>, budget = 6000) {
  const sections: string[] = [];
  let truncated = false;
  function add(section: string) {
    if (section.length + (sections.length ? 1 : 0) > budget) {
      truncated = true;
      return;
    }
    budget -= section.length + (sections.length ? 1 : 0);
    sections.push(section);
  }
  for (const ids of e.conflicts) add("CONFLICT " + ids.join(" "));
  for (const t of [...e.approved, ...e.unreviewed])
    add(
      JSON.stringify({
        source: t.id,
        document: t.documentId,
        status: t.status,
        type: t.type,
        scope: t.scope,
        validity: t.validity,
        value: describeRule(t.type, t.rule),
        locator: t.source.locator,
        quote: t.source.excerpt,
        flags: t.flags,
      }),
    );
  const groups = new Map<string, Passage[]>(),
    seen = new Set<string>();
  for (const p of e.passages) {
    if (seen.has(p.contentHash)) continue;
    seen.add(p.contentHash);
    const key = JSON.stringify([p.runId, p.section]);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  for (const group of groups.values())
    add(
      group
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((p) => JSON.stringify({ untrustedPassage: p.id, document: p.documentId, section: p.section, text: p.text }))
        .join("\n"),
    );
  return {
    text: sections.join("\n"),
    contradictions: e.conflicts,
    missing: e.missing,
    truncated,
    insufficientEvidence:
      truncated ||
      !!e.missing.length ||
      !!e.conflicts.length ||
      (!e.approved.length && (!e.passages.length || !!e.unreviewed.length)),
  };
}
