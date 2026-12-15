import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { StoredTerm } from "../../lib/commercial/terms.ts";
import { loadTerms } from "../commercial/store.ts";
import { canonicalJson } from "../procurement/comparisons.ts";
import { formatLocator } from "../../lib/format.ts";
import type { ParsedRow } from "../pipeline/types.ts";
import { visibleChunks, type Filters, type RetrievalReader } from "./documents.ts";

const uuid = z.uuid();
const span = z.number().int().min(0).max(10_000_000);
const source = { versionId: uuid, id: uuid };
export const SourceReference = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("passage"), ...source, rowId: z.string().min(1).max(200).optional(), cellId: z.string().min(1).max(200).optional() }).strict(),
  z.object({ kind: z.literal("term"), ...source, revision: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ kind: z.literal("comparison"), id: uuid, requestLineId: z.string().min(1).max(64) }).strict(),
]);
export type SourceReference = z.infer<typeof SourceReference>;
export const CitationInput = z.object({
  source: SourceReference,
  quote: z.string().min(1).max(2000).optional(),
  span: z.object({ start: span, end: span }).strict().refine((s) => s.end > s.start).optional(),
}).strict().refine((input) => input.source.kind !== "passage" || !input.source.cellId || !!input.source.rowId);

const clean = (s: string) => s.replace(/\s+/gu, " ").trim();
export const termRevision = (term: StoredTerm) => createHash("sha256")
  .update(canonicalJson([term.basis, term.status, term.scope, term.validity, term.rule, term.reviewedAt]))
  .digest("hex");

export type Assessment = "supported" | "unsupported" | "uncertain";
export interface ClaimVerifier {
  assess(claim: string, evidence: { source: SourceReference; text: string }): Promise<{
    relevant: boolean | "uncertain";
    support: Assessment;
  }>;
}

type Access = Pick<Filters, "workspaceId" | "projectId" | "supplierId" | "documentId" | "documentVersionId" | "allowHistorical">;

export async function resolveCitation(db: RetrievalReader, access: Access, raw: unknown) {
  const parsed = CitationInput.safeParse(raw);
  if (!parsed.success) return { valid: false, reason: "invalid_reference" } as const;
  const { source: ref, quote, span } = parsed.data;
  let evidence: { text: string; locators: string[]; status: string; fact?: { type: string; value: unknown } };
  if (ref.kind === "comparison") {
    const [row] = await db.execute<{ line: Record<string, unknown> }>(sql`
      select jsonb_build_object('requestLineId',line->'requestLineId','lowest',line->'lowest',
        'options',coalesce((select jsonb_agg(option_value - 'evidence')
          from jsonb_array_elements(line->'options') as options(option_value)), '[]'::jsonb)) as line
      from procurement_comparisons p
      join procurement_requests r on r.id=p.request_id and r.workspace_id=p.workspace_id
      cross join lateral jsonb_array_elements(p.result->'lines') line
      where p.workspace_id=${access.workspaceId} and p.id=${ref.id}
        ${access.projectId ? sql`and r.project_id=${access.projectId}` : sql.empty()}
        and line->>'requestLineId'=${ref.requestLineId} limit 1`);
    if (!row || access.documentId || access.documentVersionId || access.supplierId)
      return { valid: false, reason: "unavailable" } as const;
    evidence = { text: canonicalJson(row.line), locators: [ref.requestLineId], status: "historical_calculation_snapshot" };
  } else {
    if (access.documentVersionId && access.documentVersionId !== ref.versionId) return { valid: false, reason: "unavailable" } as const;
    const visibility = visibleChunks({
      ...access,
      documentVersionId: ref.versionId,
      allowHistorical: access.allowHistorical === true && access.documentVersionId === ref.versionId,
    });
    if (ref.kind === "term") {
      const [run] = await db.execute<{ runId: string; documentVersionId: string; documentId: string; supplierId: string }>(sql`
        select c.run_id "runId",v.id "documentVersionId",d.id "documentId",d.supplier_id "supplierId"
        from ${visibility} join commercial_terms t on t.workspace_id=c.workspace_id and t.run_id=c.run_id
        and t.document_version_id=v.id where t.id=${ref.id} limit 1`);
      const [term] = run ? await loadTerms(db, access.workspaceId, [run], [ref.id]) : [];
      if (!term || term.status === "rejected" || termRevision(term) !== ref.revision)
        return { valid: false, reason: "unavailable" } as const;
      evidence = {
        text: term.source.excerpt, locators: term.source.locator ? [term.source.locator] : [], status: term.status,
        fact: { type: term.type, value: { rule: term.rule, scope: term.scope, validity: term.validity } },
      };
    } else {
      const [row] = await db.execute<{ rows: ParsedRow[] }>(sql`
        select (select coalesce(jsonb_agg(selected.row_value order by selected.position), '[]'::jsonb) from (
          select item.row_value, item.position from jsonb_array_elements(r.parsed->'rows') with ordinality as item(row_value, position)
          where exists(select 1 from jsonb_array_elements(c.refs) as refs(ref_value)
            where refs.ref_value->>'rowId'=item.row_value->>'id')
            ${ref.rowId ? sql`and item.row_value->>'id'=${ref.rowId}` : sql.empty()}
          order by item.position limit 1000
        ) selected) rows
        from ${visibility} join extraction_runs r on r.id=c.run_id
          and r.workspace_id=c.workspace_id and r.document_version_id=v.id
        where c.id=${ref.id}`);
      const cells = row?.rows.flatMap((item) => item.cells).filter((cell) => !ref.cellId || cell.id === ref.cellId);
      if (!cells?.length) return { valid: false, reason: "unavailable" } as const;
      evidence = { text: cells.map((cell) => cell.text).join("\n"), locators: [...new Set(cells.map((cell) => formatLocator(cell.locator)))], status: "original_document_evidence" };
    }
  }
  const text = span ? evidence.text.slice(span.start, span.end) : evidence.text;
  if ((span && span.end > evidence.text.length) || (quote && (!clean(quote) || !clean(text).includes(clean(quote)))))
    return { valid: false, reason: "quote_mismatch" } as const;
  return { valid: true, source: ref, ...evidence, text, relevant: "uncertain", support: "uncertain" } as const;
}
