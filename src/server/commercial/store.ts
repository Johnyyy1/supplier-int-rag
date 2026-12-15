import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { termReview, type TermEvent } from "../../lib/commercial/review.ts";
import { checkTermValue, type StoredTerm, type TermProposal } from "../../lib/commercial/terms.ts";
import { getDb, schema, type Db } from "../db/client.ts";
import { chunkRepresentation, CHUNKER_VERSION, fold, REPRESENTATION_VERSION, type DocumentRepresentation } from "../documents/representation.ts";
import { canonicalJson } from "../procurement/comparisons.ts";
import { getDocumentDetail, isUuid, RequestError } from "../records.ts";

/**
 * Persistence for M2.2 derived data: term proposals and chunks are written with
 * their run (inside the job's transaction); review decisions are appended per
 * document version and bind to the proposal's basis hash.
 */

const { commercialTerms: terms, commercialTermEvents: events, documentChunks: chunks } = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Pick<Db, "select">;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** What a reviewer actually judged: type, value, scope, validity and the cited evidence. */
export const termBasis = (p: TermProposal) =>
  sha(canonicalJson([p.type, p.rule, p.scope, p.validity, p.source.excerpt, p.source.cellIds, p.source.value]));

export interface RunIds { workspaceId: string; projectId: string; supplierId: string; documentId: string; documentVersionId: string; runId: string }

/** Chunk rows for one run; keys depend only on chunker version and source rows, so they survive reprocessing. */
export function chunkRows(ids: RunIds, rep: DocumentRepresentation, proposals: TermProposal[]) {
  return chunkRepresentation(rep).map((c) => {
    const rows = new Set(c.rowIds);
    return {
      ...ids, chunkKey: sha(`${CHUNKER_VERSION}:${c.rowIds.join(",")}:${c.ordinal}`), ordinal: c.ordinal, kind: c.kind, section: c.section, heading: c.heading,
      text: c.text, normalized: fold(c.text), identifiers: c.identifiers,
      termTypes: [...new Set(proposals.filter((p) => p.source.rowIds.some((r) => rows.has(r))).map((p) => p.type))].sort(),
      refs: c.refs, contentHash: sha(c.text), chunkerVersion: CHUNKER_VERSION, representationVersion: REPRESENTATION_VERSION,
    };
  });
}

export async function storeRunArtifacts(tx: Tx, ids: RunIds, rep: DocumentRepresentation, proposals: TermProposal[]) {
  if (proposals.length)
    await tx.insert(terms).values(proposals.map((p) => ({ workspaceId: ids.workspaceId, documentVersionId: ids.documentVersionId, runId: ids.runId, key: p.key, type: p.type, basis: termBasis(p), proposal: p })));
  const rows = chunkRows(ids, rep, proposals);
  if (rows.length) await tx.insert(chunks).values(rows);
}

/** Terms of the given runs with their review state. Caller passes current runs of visible documents only. */
export async function loadTerms(db: Reader, workspaceId: string, runs: { runId: string; documentVersionId: string; documentId: string; supplierId: string }[], termIds?: string[]): Promise<StoredTerm[]> {
  if (!runs.length || termIds?.length === 0) return [];
  const rows = await db.select().from(terms).where(and(eq(terms.workspaceId, workspaceId), inArray(terms.runId, runs.map((r) => r.runId)), termIds ? inArray(terms.id, termIds) : undefined));
  if (!rows.length) return [];
  const history = await db.select().from(events)
    .where(and(eq(events.workspaceId, workspaceId),
      inArray(events.documentVersionId, [...new Set(rows.map((r) => r.documentVersionId))]),
      inArray(events.termKey, [...new Set(rows.map((r) => r.key))]),
      sql`${events.sequence} = (select latest.sequence from commercial_term_events latest
        where latest.workspace_id=${events.workspaceId} and latest.document_version_id=${events.documentVersionId}
          and latest.term_key=${events.termKey} order by latest.sequence desc limit 1)`,
    ));
  return rows.map((row) => {
    const run = runs.find((r) => r.runId === row.runId)!;
    const review = termReview(row.basis, history.filter((e) => e.documentVersionId === row.documentVersionId && e.termKey === row.key) as TermEvent[]);
    const p = row.proposal;
    const proposed = { rule: p.rule, scope: p.scope, validity: p.validity };
    return { ...p, ...(review.value ?? proposed), id: row.id, documentVersionId: row.documentVersionId, documentId: run.documentId, supplierId: run.supplierId, runId: row.runId, status: review.status, proposed, reviewedBy: review.reviewedBy, reviewedAt: review.reviewedAt, note: review.note, basis: row.basis };
  }).sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
}

export async function termHistory(db: Reader, workspaceId: string, documentVersionId: string) {
  return db.select({ sequence: events.sequence, termKey: events.termKey, action: events.action, value: events.value, note: events.note, actor: events.actor, createdAt: events.createdAt, basis: events.basis })
    .from(events).where(and(eq(events.workspaceId, workspaceId), eq(events.documentVersionId, documentVersionId))).orderBy(asc(events.sequence));
}

export const TermReviewInput = z.object({
  runId: z.uuid(),
  key: z.string().min(1).max(200),
  /** Basis the reviewer saw; a mismatch means the term changed meanwhile. */
  basis: z.string().regex(/^[0-9a-f]{64}$/),
  action: z.enum(["approve", "correct", "reject", "reopen"]),
  value: z.unknown().optional(),
  note: z.string().max(2000).default(""),
}).strict();

/**
 * Appends one decision for a term of the document's current run. Corrections
 * (value, scope or validity) pass the same bounded validation as extraction.
 * Locks the version row so concurrent decisions serialize.
 */
export async function reviewTerm(workspaceId: string, actor: string, documentId: string, raw: unknown) {
  if (!isUuid(documentId)) throw new RequestError(404, "Dokument neexistuje.");
  const parsed = TermReviewInput.safeParse(raw);
  if (!parsed.success) throw new RequestError(400, "Neplatný požadavek kontroly podmínky.");
  const input = parsed.data;
  return getDb().transaction(async (tx) => {
    const detail = await getDocumentDetail(workspaceId, documentId, tx);
    if (!detail) throw new RequestError(404, "Dokument neexistuje.");
    const [version] = await tx.select({ id: schema.documentVersions.id, currentRunId: schema.documentVersions.currentRunId, status: schema.documentVersions.status })
      .from(schema.documentVersions).where(and(eq(schema.documentVersions.workspaceId, workspaceId), eq(schema.documentVersions.id, detail.version.id))).for("update");
    if (version.currentRunId !== input.runId || ["queued", "parsing", "extracting"].includes(version.status))
      throw new RequestError(409, "Dokument se změnil nebo zpracovává. Obnovte stránku.");
    const [term] = await tx.select().from(terms).where(and(eq(terms.workspaceId, workspaceId), eq(terms.runId, input.runId), eq(terms.key, input.key)));
    if (!term) throw new RequestError(404, "Podmínka neexistuje.");
    if (term.basis !== input.basis) throw new RequestError(409, "Podmínka se mezitím změnila. Obnovte stránku.");
    let value = null;
    if (input.action === "correct") {
      const checked = checkTermValue(term.proposal.type, input.value);
      if (!checked.ok) throw new RequestError(400, `Neplatná oprava: ${checked.error}`);
      value = checked.value;
    }
    if ((input.action === "reject" || input.action === "correct") && !input.note.trim()) throw new RequestError(400, "Uveďte důvod opravy nebo zamítnutí.");
    const [row] = await tx.insert(events).values({ workspaceId, documentVersionId: version.id, termKey: term.key, basis: term.basis, action: input.action, value, note: input.note.trim(), actor }).returning();
    return row;
  });
}
