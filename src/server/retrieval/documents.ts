import { sql, type SQL } from "drizzle-orm";
import { schema, type Db } from "../db/client.ts";
import type { Embedder } from "../ai/embeddings.ts";
import type { AiCallRecord } from "../ai/client.ts";
import { fold, identifiers } from "../documents/representation.ts";
import { loadTerms } from "../commercial/store.ts";
import { describeRule, isFact, type TermStatus, type TermType } from "../../lib/commercial/terms.ts";
import { fuse, queryEmbedding, type Channel } from "./products.ts";

export interface Filters {
  workspaceId: string;
  projectId?: string;
  supplierId?: string;
  documentId?: string;
  documentVersionId?: string;
  kind?: "table" | "text" | "key_value";
  termType?: TermType;
  reviewStatus?: TermStatus;
  validOn?: string;
}
type Passage = Pick<
  typeof schema.documentChunks.$inferSelect,
  | "id"
  | "text"
  | "section"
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
const visible = (
  q: Filters,
) => sql`document_chunks c join documents d on d.id=c.document_id and d.workspace_id=c.workspace_id and d.deleted_at is null
 join document_versions v on v.document_id=d.id and v.workspace_id=d.workspace_id and v.id=c.document_version_id and v.current_run_id=c.run_id
 and not exists(select 1 from document_versions newer where newer.document_id=d.id and newer.version>v.version)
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
const vectors = (key: string) =>
  sql`document_chunk_embeddings b on b.workspace_id=c.workspace_id and b.content_hash=c.content_hash and b.model_key=${key}`;
export async function chunkIndexStatus(db: Db, workspaceId: string, key: string) {
  const [row] = await db.execute<{ total: number; indexed: number }>(
    sql`select count(distinct c.content_hash)::int total,count(distinct b.content_hash)::int indexed from ${visible({ workspaceId })} left join ${vectors(key)}`,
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
      sql`select distinct on (c.content_hash) c.content_hash hash,c.text from ${visible({ workspaceId, documentId: options.documentId })} left join ${vectors(embedder.key)} where b.content_hash is null order by c.content_hash limit ${batch}`,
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
}
export async function searchChunks(db: Db, q: Search) {
  const text = q.question.trim().slice(0, 2000);
  if (!text) return [];
  const k = Math.min(100, Math.max(1, q.limit ?? 10));
  const filter = q.termType || q.reviewStatus || q.validOn ? sql`and exists(${matchingTerms(q)})` : sql.empty();
  const byId = new Map<string, Passage>();
  const lists: Parameters<typeof fuse>[0] = {};
  async function rank(channel: Channel, score: SQL, where: SQL, join = sql.empty()) {
    const rows = await db.execute<Passage & { score: number }>(
      sql`select c.id,c.text,c.section,c.ordinal,c.refs,c.kind,c.term_types "termTypes",c.content_hash "contentHash",c.document_id "documentId",c.document_version_id "documentVersionId",c.run_id "runId",c.supplier_id "supplierId",${score} score from ${visible(q)} ${join} where ${where} ${filter} order by score desc nulls last,c.id limit ${k * 3}`,
    );
    lists[channel] = rows.map(({ score, ...r }) => {
      byId.set(r.id, r);
      return { supplierProductId: r.id, score: Number(score) };
    });
  }
  if (q.mode !== "semantic") {
    const keys = identifiers(text);
    if (keys.length)
      await rank(
        "identifier",
        sql`1`,
        sql`c.identifiers && array[${sql.join(
          keys.map((key) => sql`${key}`),
          sql`,`,
        )}]::text[]`,
      );
    const tokens = fold(text)
      .match(/[a-z0-9]+/g)
      ?.slice(0, 32);
    if (tokens) {
      const query = sql`to_tsquery('simple',${tokens.map((t) => t + ":*").join(" | ")})`;
      await rank("lexical", sql`ts_rank_cd(c.search,${query})`, sql`c.search @@ ${query}`);
    }
  }
  if (q.mode !== "lexical" && q.embedder) {
    let vector: number[] | undefined;
    try {
      vector = await queryEmbedding(q.embedder, text, q.calls);
    } catch (error) {
      if (q.mode === "semantic") throw error;
      console.warn("document.query_embedding_failed");
    }
    if (vector)
      await rank(
        "semantic",
        sql`1-(b.embedding <=> ${JSON.stringify(vector)}::vector)`,
        sql`b.dimensions=${vector.length}`,
        sql`join ${vectors(q.embedder.key)}`,
      );
  }
  return fuse(lists)
    .slice(0, k)
    .map(({ supplierProductId, fused, ranks, scores }) => ({ ...byId.get(supplierProductId)!, fused, ranks, scores }));
}

const keywords: [RegExp, TermType[]][] = [
  [/doprav|shipping|delivery(?! (?:date|time))|freight|postovn/, ["delivery_fee", "free_delivery_threshold"]],
  [/minimum|minimal|moq/, ["minimum_order_quantity", "minimum_order_value"]],
  [/balen|multiples|packaging/, ["packaging_requirement"]],
  [/manipul|handling|balne/, ["handling_fee"]],
  [/poplat|order fee/, ["order_fee"]],
  [/slev|discount|rabat/, ["quantity_discount", "volume_discount"]],
  [/dph|\bvat\b/, ["vat_treatment"]],
  [/splat|payment|platb/, ["payment_terms"]],
  [/skonto|early payment/, ["early_payment_discount"]],
  [/dodan|dodaci|lead time|delivery (?:date|time)/, ["lead_time", "delivery_date"]],
  [/sklad|stock|availab|dostup/, ["availability", "stock_limitation"]],
  [/platnost|valid|expir/, ["offer_validity"]],
  [/region|uzemi|geograph/, ["geographic_restriction"]],
  [/vyjim|neplati|except|exclu/, ["product_exclusion"]],
  [/podmink|condition/, ["supplier_condition"]],
];
export async function retrieveEvidence(db: Db, q: Search) {
  const types = q.termType
    ? [q.termType]
    : [...new Set(keywords.filter(([re]) => re.test(fold(q.question))).flatMap(([, t]) => t))];
  const passages = await searchChunks(db, q);
  if (!types.length && !passages.length) return { approved: [], unreviewed: [], conflicts: [], passages, missing: types };
  const rows = await db.execute<Pick<Passage, "runId" | "documentId" | "documentVersionId" | "supplierId"> & { id: string }>(
    sql`select distinct t.id,c.run_id "runId",c.document_id "documentId",c.document_version_id "documentVersionId",c.supplier_id "supplierId" from ${visible(q)} cross join lateral (${matchingTerms(q, types)}) t ${types.length ? sql.empty() : sql`where c.id in ${passages.map((p) => p.id)}`}`,
  );
  const ids = new Set(rows.map((r) => r.id));
  const terms = (await loadTerms(db, q.workspaceId, [...new Map(rows.map((r) => [r.runId, r])).values()])).filter((t) =>
    ids.has(t.id),
  );
  const approved = terms.filter((t) => isFact(t.status));
  const unreviewed = terms.filter((t) => t.status === "proposed" || t.status === "changed");
  const conflicts = approved.flatMap((a, i) =>
    approved
      .slice(i + 1)
      .filter(
        (b) =>
          a.supplierId === b.supplierId &&
          a.type === b.type &&
          (a.documentVersionId === b.documentVersionId || a.scope.level === "supplier" || b.scope.level === "supplier") &&
          (a.scope.level === "supplier" || b.scope.level === "supplier" || JSON.stringify(a.scope) === JSON.stringify(b.scope)) &&
          (!a.validity.until || !b.validity.from || a.validity.until >= b.validity.from) &&
          (!b.validity.until || !a.validity.from || b.validity.until >= a.validity.from) &&
          JSON.stringify(a.rule) !== JSON.stringify(b.rule),
      )
      .map((b) => [a.id, b.id]),
  );
  return { approved, unreviewed, conflicts, passages, missing: types.filter((type) => !approved.some((t) => t.type === type)) };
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
