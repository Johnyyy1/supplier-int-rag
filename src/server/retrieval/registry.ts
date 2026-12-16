import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Session } from "../auth.ts";
import { getDb, schema } from "../db/client.ts";
import { readSnapshot } from "../matching/service.ts";
import { procurementTools, runProcurementTool, type ProcurementToolName } from "../procurement/tools.ts";
import { normalizeName, RequestError } from "../records.ts";
import { TERM_STATUSES, TERM_TYPES } from "../../lib/commercial/terms.ts";
import { CitationInput, resolveCitation, SourceReference } from "./citations.ts";
import { buildContext, ContextBudget } from "./context.ts";
import { expandNeighbors, retrieveEvidence, type RetrievalReader } from "./documents.ts";
import { retrievalIndexVersion, type RetrievalEvent, type RetrievalTelemetry } from "./observability.ts";
import { currentProductSource } from "./products.ts";
import { Question, understandQuery } from "./query.ts";

const id = z.uuid();
const scope = {
  projectId: id.optional(), supplierId: id.optional(), documentId: id.optional(), documentVersionId: id.optional(),
};
const searchInput = z.object({
  ...scope, question: Question, limit: z.number().int().min(1).max(25).default(10),
  termType: z.enum(TERM_TYPES).optional(), reviewStatus: z.enum(TERM_STATUSES).optional(),
  validOn: z.iso.date().optional(), kind: z.enum(["text", "table", "key_value"]).optional(),
  budget: ContextBudget.default({ contextLimit: 16000, reservedTokens: 4000, evidenceTokens: 8000 }),
}).strict();

const contextOut = z.object({
  entries: z.array(z.object({ sources: z.array(SourceReference), text: z.string() })),
  text: z.string(), missingEvidence: z.array(z.enum(TERM_TYPES)), insufficientEvidence: z.boolean(),
  potentialConflicts: z.array(z.array(SourceReference.optional())),
  possibleConflicts: z.array(z.object({
    kind: z.enum(["approved", "provisional", "approved_vs_provisional"]), type: z.enum(TERM_TYPES), supplierId: z.string(), supplierName: z.string().nullable(),
    terms: z.array(z.object({ source: SourceReference, status: z.string(), value: z.string(), quote: z.string() })),
  })),
  metrics: z.object({
    retrievedChunks: z.number(), includedChunks: z.number(), excludedChunks: z.number(), duplicates: z.number(),
    estimatedTokens: z.number(), chunkCoverage: z.number().nullable(), truncationReasons: z.array(z.string()),
  }),
});

const citationOut = z.discriminatedUnion("valid", [
  z.object({ valid: z.literal(false), reason: z.enum(["invalid_reference", "unavailable", "quote_mismatch"]) }),
  z.object({ valid: z.literal(true), source: SourceReference, text: z.string(), locators: z.array(z.string()), status: z.string(),
    fact: z.object({ type: z.string(), value: z.unknown() }).optional(),
    relevant: z.literal("uncertain"), support: z.literal("uncertain") }),
]);

type ToolSession = Session & {
  /** Supplied by trusted application code after checking the version-specific access policy. */
  historicalVersions?: ReadonlySet<string>;
};

interface Operation {
  session: ToolSession;
  event: RetrievalEvent;
  modelBudget: z.infer<typeof ContextBudget>;
  expandAdjacent: boolean;
}

function define<I, O>(input: z.ZodType<I>, output: z.ZodType<O>, run: (db: RetrievalReader, op: Operation, args: I) => Promise<O>) {
  return { input, output, run };
}

function historical(session: ToolSession, documentVersionId?: string) {
  return !!documentVersionId && session.historicalVersions?.has(documentVersionId) === true;
}

const retrieve = define(searchInput, contextOut, async (db, { session, event, modelBudget, expandAdjacent }, args) => {
  event.category = understandQuery(args.question).category;
  const expand = expandAdjacent && event.tool === "retrieveCommercialEvidence";
  event.configuration = expand ? "domain_lexical_adjacent" : "domain_lexical";
  const filters = { ...args, workspaceId: session.workspaceId, allowHistorical: historical(session, args.documentVersionId) };
  const evidence = await retrieveEvidence(db, {
    ...filters,
    onSearch: ({ ms, ...metrics }) => Object.assign(event, metrics, { retrievalMs: ms }),
  });
  const start = performance.now();
  const neighbors = expand ? await expandNeighbors(db, filters, evidence.passages) : [];
  const context = buildContext(evidence, {
    contextLimit: Math.min(args.budget.contextLimit, modelBudget.contextLimit),
    reservedTokens: Math.max(args.budget.reservedTokens, modelBudget.reservedTokens),
    evidenceTokens: Math.min(args.budget.evidenceTokens, modelBudget.evidenceTokens),
  }, neighbors);
  event.contextMs = performance.now() - start;
  const ids = [...new Set(context.possibleConflicts.map((c) => c.supplierId))];
  if (ids.length) {
    const names = new Map((await db.execute<{ id: string; name: string }>(sql`select id,name from suppliers where workspace_id=${session.workspaceId} and id in ${ids}`)).map((r) => [r.id, r.name]));
    for (const c of context.possibleConflicts) c.supplierName = names.get(c.supplierId) ?? null;
  }
  return context;
});

const supplierSchema = z.object({ id, name: z.string() });
const productSchema = z.object({
  id, supplierId: id, name: z.string(), mpn: z.string().nullable(), status: z.enum(schema.MATCH_STATUSES),
  documentId: id, versionId: id, runId: id, rowId: z.string(),
});
const lookupInput = z.object({ identifier: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9./-]{0,79}$/), projectId: id.optional(), supplierId: id.optional() }).strict();
const historyOut = z.array(z.object({
  id, requestVersionId: id, status: z.string(), verification: z.string().nullable(),
  policy: z.string(), solverVersion: z.string(), createdBy: z.string(), createdAt: z.string(),
}));

export const evidenceTools = {
  searchSupplierDocuments: retrieve,
  retrieveCommercialEvidence: retrieve,
  verifyCitation: define(z.object({ ...scope, citation: CitationInput }).strict(), citationOut, async (db, { session, event }, args) => {
    event.configuration = "citation";
    const result = await resolveCitation(db, {
      ...args, workspaceId: session.workspaceId, allowHistorical: historical(session, args.documentVersionId),
    }, args.citation);
    event.citation = result.valid ? "valid" : "invalid";
    return result;
  }),
  lookupSupplier: define(z.object({ name: z.string().trim().min(1).max(200) }).strict(), z.array(supplierSchema), async (db, { session }, args) =>
    db.execute<z.infer<typeof supplierSchema>>(sql`select id,name from suppliers
      where workspace_id=${session.workspaceId} and normalized_name=${normalizeName(args.name)} order by id limit 25`)),
  lookupProduct: define(lookupInput, z.array(productSchema), async (db, { session }, args) => {
    const { supplierProducts: sp } = schema;
    const key = args.identifier.toUpperCase().replace(/[-/.]/g, "");
    return db.execute<z.infer<typeof productSchema>>(sql`
      select p.id,${sp.supplierId} "supplierId",p.name,${sp.mpn} mpn,${sp.matchStatus} status,
        ${sp.source}->>'documentId' "documentId",${sp.source}->>'versionId' "versionId",
        ${sp.source}->>'runId' "runId",${sp.source}->>'sourceRowId' "rowId"
      from ${sp} join products p on p.id=${sp.productId} and p.workspace_id=${sp.workspaceId}
      where ${sp.workspaceId}=${session.workspaceId} and ${currentProductSource}
        ${args.projectId ? sql`and ${sp.source}->>'projectId'=${args.projectId}` : sql.empty()}
        ${args.supplierId ? sql`and ${sp.supplierId}=${args.supplierId}` : sql.empty()}
        and ${sp.matchStatus} in ('confirmed','auto_linked','distinct')
        and ${key} in (upper(regexp_replace(${sp.mpn},'[-/.]','','g')),
          upper(regexp_replace(${sp.gtin},'[-/.]','','g')),upper(regexp_replace(${sp.supplierCode},'[-/.]','','g')))
      order by p.id,${sp.id} limit 25`);
  }),
  listComparisonHistory: define(z.object({ requestId: id }).strict(), historyOut, (db, { session }, args) =>
    db.execute<z.infer<typeof historyOut>[number]>(sql`select id,request_version_id "requestVersionId",status,verification,
      policy,solver_version "solverVersion",created_by "createdBy",created_at::text "createdAt"
      from procurement_comparisons where workspace_id=${session.workspaceId} and request_id=${args.requestId}
      order by created_at desc,id limit 50`)),

} as const;

export type EvidenceToolName = keyof typeof evidenceTools;
export const copilotTools = { ...procurementTools, ...evidenceTools };

export async function runCopilotTool(
  session: ToolSession, name: string, raw: unknown,
  options: { correlationId?: string; record?: RetrievalTelemetry; modelBudget?: z.infer<typeof ContextBudget>; expandAdjacent?: boolean } = {},
) {
  const operationId = randomUUID();
  const started = performance.now();
  const known = Object.hasOwn(copilotTools, name);
  const event: RetrievalEvent = {
    operationId, tool: known ? name : "unknown", elapsedMs: 0, indexVersion: retrievalIndexVersion,
    correlationId: id.safeParse(options.correlationId).data,
  };
  const error = (reason: NonNullable<RetrievalEvent["error"]>) => {
    event.error = reason;
    return { operationId, ok: false, error: reason } as const;
  };
  try {
    if (!known || !id.safeParse(session.workspaceId).success || !session.userId) return error("invalid_input");
    const tool = copilotTools[name as keyof typeof copilotTools];
    const args = tool.input.safeParse(raw);
    if (!args.success) return error("invalid_input");
    const modelBudget = ContextBudget.safeParse(options.modelBudget ?? { contextLimit: 16000, reservedTokens: 4000, evidenceTokens: 8000 });
    if (!modelBudget.success) return error("invalid_input");
    let data: unknown;
    if (Object.hasOwn(evidenceTools, name)) {
      const evidenceTool = evidenceTools[name as EvidenceToolName];
      data = await readSnapshot(getDb(), async (db) => {
        await db.execute(sql`set local statement_timeout = '2s'`);
        return (evidenceTool.run as (db: RetrievalReader, op: Operation, args: unknown) => Promise<unknown>)(db, {
          session, event, modelBudget: modelBudget.data, expandAdjacent: options.expandAdjacent === true,
        }, args.data);
      });
      data = evidenceTool.output.parse(data);
    } else {
      event.configuration = "structured";
      data = await runProcurementTool(session.workspaceId, name as ProcurementToolName, args.data);
    }
    if (Buffer.byteLength(JSON.stringify(data)) > 250_000) return error("response_limit");
    return { ok: true, operationId, data } as const;
  } catch (cause) {
    return error(cause instanceof RequestError ? (cause.status === 404 ? "unavailable" : "invalid_input") : "execution_failed");
  } finally {
    try {
      options.record?.({ ...event, elapsedMs: performance.now() - started });
    } catch {
      // Telemetry delivery must never change the tool result.
    }
  }
}
