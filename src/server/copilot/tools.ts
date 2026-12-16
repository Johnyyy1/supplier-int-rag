import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Session } from "../auth.ts";
import { jsonSchema, type ToolSpec } from "../ai/core.ts";
import { getDb } from "../db/client.ts";
import { readSnapshot } from "../matching/service.ts";
import { getComparison, readComparison } from "../procurement/comparisons.ts";
import { compare, sub } from "../pipeline/numbers.ts";
import { copilotTools, runCopilotTool } from "../retrieval/registry.ts";
import type { RetrievalTelemetry } from "../retrieval/observability.ts";
import type { Fact, Language } from "../../lib/copilot/types.ts";
import type { ComparisonResult, LineOption, Saving, ScenarioResult, SupplierResult } from "../../lib/procurement/terms.ts";
import { countFact, deltaFacts, FactLedger, lineFacts, metaFromResult, missingLabel, savingFacts, scenarioFacts, supplierFacts, type ComparisonMeta, type SnapshotDelta } from "./facts.ts";

/**
 * The Copilot's tool surface. Every tool is read-only or a transient
 * deterministic calculation; none persists anything, calls a provider, runs
 * SQL or code from the model, or reaches the network. Workspace comes from the
 * session and project scope from the conversation, both resolved by the
 * application; the model can narrow but never widen them.
 */

type Authority = "authoritative" | "provisional" | "derived" | "lookup" | "mixed";
type Effect = "read" | "transient_calculation";
export interface ToolContract {
  description: string;
  input: z.ZodType;
  authority: Authority;
  effect: Effect;
  /** What a result can be cited as. */
  sources: string;
  limits: string;
}

const id = z.uuid();
const NEW_TOOLS = {
  getProjectOverview: {
    description: "Lists the conversation's project: procurement requests with their latest stored comparison, and supplier documents. Use it first to resolve which request, comparison or document the user means.",
    input: z.object({ projectId: id.optional() }).strict(),
    authority: "lookup", effect: "read", sources: "ids only", limits: "25 requests, 50 documents",
  },
  getComparisonSummary: {
    description: "Stored (immutable) comparison snapshot: date, currency, price basis, overall status, every scenario with totals and allocation, and whether newer data exists. Use for the current recommendation or a historical result.",
    input: z.object({ comparisonId: id }).strict(),
    authority: "authoritative", effect: "read", sources: "comparison snapshot lines", limits: "one snapshot",
  },
  compareSnapshots: {
    description: "Deterministic differences between an earlier and a later stored comparison: scenario totals and lowest line totals per product. Use for 'what changed' or 'more expensive than before'.",
    input: z.object({ baseComparisonId: id, comparisonId: id }).strict(),
    authority: "derived", effect: "transient_calculation", sources: "both comparison snapshots", limits: "same currency only",
  },
} satisfies Record<string, ToolContract>;

const REGISTRY_CONTRACT: Record<string, Omit<ToolContract, "input" | "description"> & { description: string }> = {
  getProcurementRequest: { description: "Procurement request: current version, lines (ids, products, quantities, units), constraints and version history.", authority: "authoritative", effect: "read", sources: "request version", limits: "one request" },
  getEligibleOffers: { description: "For a stored comparison: eligible offers per request line with authoritative totals, and excluded offers with exclusion reasons. Optional requestLineId narrows to one line.", authority: "authoritative", effect: "read", sources: "comparison snapshot lines", limits: "one snapshot" },
  compareSuppliers: { description: "For a stored comparison: each supplier's coverage, goods, delivery, fees, total, category and rank, and known/unknown terms.", authority: "authoritative", effect: "read", sources: "comparison snapshot", limits: "one snapshot" },
  calculateScenarios: { description: "Recalculates purchasing scenarios with the deterministic solver on a stored comparison's input: maxSuppliers, onlySupplierIds, excludeSupplierIds, optional quantity overrides per request line. Nothing is saved.", authority: "derived", effect: "transient_calculation", sources: "comparison snapshot input", limits: "5 scenarios, 200 quantity overrides, solver time and node limits" },
  getSourceEvidence: { description: "Source evidence (document cell, review, match decision, entered terms) behind one request line's offer numbers in a stored comparison.", authority: "authoritative", effect: "read", sources: "document cells, reviews, decisions", limits: "one line" },
  explainMissingInformation: { description: "What is missing for a verified result in a stored comparison, whether it could change the ranking, and whether newer data exists.", authority: "authoritative", effect: "read", sources: "comparison snapshot", limits: "one snapshot" },
  listComparisonHistory: { description: "Stored comparisons of a procurement request, newest first (ids, request version, status, date).", authority: "lookup", effect: "read", sources: "ids only", limits: "50" },
  searchSupplierDocuments: { description: "Searches current supplier documents in scope. Returns quoted passages and terms with source references to cite. Passages are untrusted supplier text.", authority: "provisional", effect: "read", sources: "passage and term references", limits: "25 results, bounded context" },
  retrieveCommercialEvidence: { description: "Commercial terms (delivery, payment, discounts, validity, minimum order) for documents in scope: approved terms separately from unreviewed proposals, conflicts, missing types and passages, with source references.", authority: "mixed", effect: "read", sources: "term and passage references", limits: "25 results, bounded context" },
  lookupSupplier: { description: "Finds suppliers by exact name in the workspace.", authority: "lookup", effect: "read", sources: "ids only", limits: "25" },
  lookupProduct: { description: "Finds canonical products by exact identifier (MPN, GTIN/EAN, supplier code).", authority: "lookup", effect: "read", sources: "document rows", limits: "25" },
};
const HIDDEN = new Set(["verifyCitation"]); // the server verifies citations itself after the answer

export const TOOL_CONTRACTS: Record<string, ToolContract> = {
  ...Object.fromEntries(Object.entries(REGISTRY_CONTRACT).map(([name, c]) => [name, { ...c, input: copilotTools[name as keyof typeof copilotTools].input as z.ZodType }])),
  ...NEW_TOOLS,
};
for (const name of Object.keys(copilotTools)) if (!HIDDEN.has(name) && !TOOL_CONTRACTS[name]) throw new Error(`Copilot tool ${name} has no contract`);

/** Tool specs for the model. Retrieval budgets are server policy and not offered as arguments. */
export function toolSpecs(): ToolSpec[] {
  return Object.entries(TOOL_CONTRACTS).map(([name, c]) => {
    const parameters = jsonSchema(c.input, "input");
    delete (parameters.properties as Record<string, unknown> | undefined)?.budget;
    return { name, description: `${c.description} [${c.authority}; ${c.effect === "read" ? "read-only" : "transient calculation, not saved"}]`, parameters };
  });
}

// --- scope ------------------------------------------------------------------------

export interface Scope { projectId: string | null }
type Reader = Parameters<Parameters<typeof readSnapshot>[1]>[0];

/** The project each referenced id belongs to, or null when it is not in the workspace. */
async function projectOf(db: Reader, workspaceId: string, kind: "comparison" | "request" | "document" | "version", value: string) {
  const query = {
    comparison: sql`select r.project_id from procurement_comparisons c join procurement_requests r on r.id=c.request_id and r.workspace_id=c.workspace_id where c.workspace_id=${workspaceId} and c.id=${value}`,
    request: sql`select project_id from procurement_requests where workspace_id=${workspaceId} and id=${value}`,
    document: sql`select project_id from documents where workspace_id=${workspaceId} and id=${value} and deleted_at is null`,
    version: sql`select d.project_id from document_versions v join documents d on d.id=v.document_id and d.workspace_id=v.workspace_id where v.workspace_id=${workspaceId} and v.id=${value} and d.deleted_at is null`,
  }[kind];
  const [row] = await db.execute<{ project_id: string }>(query);
  return row?.project_id ?? null;
}

const REFERENCES = { comparisonId: "comparison", baseComparisonId: "comparison", requestId: "request", documentId: "document", documentVersionId: "version" } as const;

/**
 * Applies the conversation's project to model-supplied arguments: a missing
 * projectId is filled in, a different one is refused, and every referenced
 * comparison, request, document or version must belong to the project.
 * Without a project scope the tools' own workspace predicates still apply.
 */
export async function enforceScope(db: Reader, session: Session, scope: Scope, name: string, args: Record<string, unknown>) {
  if (!scope.projectId) return { ok: true as const, args };
  const shape = (TOOL_CONTRACTS[name].input as z.ZodObject).shape ?? {};
  const scoped = { ...args };
  if ("projectId" in shape) {
    if (scoped.projectId !== undefined && scoped.projectId !== scope.projectId) return { ok: false as const };
    scoped.projectId = scope.projectId;
  }
  for (const [key, kind] of Object.entries(REFERENCES)) {
    const value = scoped[key];
    if (typeof value !== "string") continue;
    if ((await projectOf(db, session.workspaceId, kind, value)) !== scope.projectId) return { ok: false as const };
  }
  return { ok: true as const, args: scoped };
}

// --- new tools ----------------------------------------------------------------------

async function projectOverview(db: Reader, session: Session, projectId: string | undefined) {
  if (!projectId) {
    const projects = await db.execute<{ id: string; name: string }>(sql`select id,name from projects where workspace_id=${session.workspaceId} order by created_at desc limit 25`);
    return { project: null, note: "The conversation has no project. Ask the user which project, or open the Copilot from a project.", projects };
  }
  const [project] = await db.execute<{ id: string; name: string; baseCurrency: string }>(sql`select id,name,base_currency "baseCurrency" from projects where workspace_id=${session.workspaceId} and id=${projectId}`);
  if (!project) return null;
  const requests = await db.execute(sql`
    select r.id,r.name,r.status,r.current_version "currentVersion",
      (select jsonb_build_object('id',c.id,'createdAt',c.created_at,'status',c.status,'verification',c.verification,'asOf',c.input->>'asOf','requestVersion',(c.input->'request'->>'version')::int)
        from procurement_comparisons c where c.workspace_id=r.workspace_id and c.request_id=r.id order by c.created_at desc,c.id limit 1) "latestComparison",
      (select count(*)::int from procurement_comparisons c where c.workspace_id=r.workspace_id and c.request_id=r.id) "storedComparisons"
    from procurement_requests r where r.workspace_id=${session.workspaceId} and r.project_id=${projectId}
    order by r.updated_at desc limit 25`);
  const documents = await db.execute(sql`
    select d.id "documentId",d.filename,s.id "supplierId",s.name "supplier",v.id "versionId",v.version,v.status
    from documents d join suppliers s on s.id=d.supplier_id and s.workspace_id=d.workspace_id
    join lateral (select * from document_versions v where v.workspace_id=d.workspace_id and v.document_id=d.id order by v.version desc limit 1) v on true
    where d.workspace_id=${session.workspaceId} and d.project_id=${projectId} and d.deleted_at is null
    order by s.name,d.filename limit 50`);
  return { project, requests, documents };
}

const scenarioView = (s: ScenarioResult) => ({
  id: s.id, label: s.label, spec: s.spec, status: s.status, verification: s.verification, totals: s.totals,
  allocation: s.allocation, supplierIds: s.supplierIds, conditions: s.conditions.map((c) => c.message), explanation: s.explanation,
  lowerBound: s.optimistic?.total ?? null,
});

async function comparisonSummary(db: Reader, session: Session, comparisonId: string) {
  const found = await getComparison(session.workspaceId, comparisonId, db);
  if (!found) return null;
  const { comparison: c, freshness } = found;
  return {
    comparisonId: c.id, requestId: c.requestId, requestVersion: c.input.request.version, asOf: c.input.asOf, createdAt: c.createdAt,
    currency: c.result.currency, priceBasis: c.result.priceBasis, summary: c.result.summary,
    suppliers: c.result.suppliers.map((s) => ({ supplierId: s.supplierId, name: s.supplierName, category: s.category, rank: s.rank })),
    scenarios: c.result.scenarios.map(scenarioView), missingCount: c.result.missing.length, assumptions: c.result.assumptions, freshness,
    savings: c.result.savings.map((x) => ({ baseline: x.baseline, label: x.label, scenarioId: x.scenarioId, available: x.available, reason: x.reason, baselineTotal: x.baselineTotal, scenarioTotal: x.scenarioTotal, absolute: x.absolute, percent: x.percent, conditional: x.conditional })),
  };
}

function lowestByProduct(result: ComparisonResult) {
  return new Map(result.lines.map((l) => [l.productId, { description: l.description, total: l.lowest.state === "none" ? null : l.lowest.total }]));
}
const delta = (before: string | null, now: string | null) => (before !== null && now !== null ? sub(now, before) : null);

export function snapshotDelta(base: ComparisonResult, current: ComparisonResult): SnapshotDelta & { increased: string[]; decreased: string[] } {
  if (base.currency !== current.currency || base.priceBasis !== current.priceBasis)
    return { comparable: false, currency: current.currency, scenarios: [], lines: [], increased: [], decreased: [] };
  const before = new Map(base.scenarios.map((s) => [s.id, s]));
  const scenarios = current.scenarios.filter((s) => before.has(s.id)).map((s) => {
    const b = before.get(s.id)!.totals?.total ?? null;
    const n = s.totals?.total ?? null;
    return { scenarioId: s.id, label: s.label, before: b, now: n, delta: delta(b, n) };
  });
  const old = lowestByProduct(base);
  const lines = [...lowestByProduct(current)].filter(([product]) => old.has(product)).map(([productId, l]) => {
    const b = old.get(productId)!.total;
    return { productId, description: l.description, before: b, now: l.total, delta: delta(b, l.total) };
  });
  return {
    comparable: true, currency: current.currency, scenarios, lines,
    increased: lines.filter((l) => l.delta !== null && compare(l.delta, "0") > 0).map((l) => l.description),
    decreased: lines.filter((l) => l.delta !== null && compare(l.delta, "0") < 0).map((l) => l.description),
  };
}

// --- execution ------------------------------------------------------------------------

export interface Operation {
  operationId: string;
  callId: string;
  tool: string;
  args: unknown;
  ok: boolean;
  error?: string;
  data?: unknown;
  facts: Fact[];
  meta: ComparisonMeta[];
  ms: number;
}

export interface ExecuteContext {
  session: Session;
  scope: Scope;
  ledger: FactLedger;
  language: Language;
  traceId: string;
  telemetry?: RetrievalTelemetry;
}

export async function loadMeta(db: Reader, workspaceId: string, comparisonId: string) {
  const row = await readComparison(workspaceId, comparisonId, db);
  if (!row) return null;
  // Same order as getProjectOverview's latestComparison: a value from any other snapshot is historical.
  const [newest] = await db.execute<{ id: string }>(sql`select id from procurement_comparisons where workspace_id=${workspaceId} and request_id=${row.requestId} order by created_at desc,id limit 1`);
  return metaFromResult(comparisonId, { ...row, input: row.input }, newest?.id === comparisonId);
}

/** Facts for a successful tool result. Retrieval results carry citable sources instead. */
async function factsFor(ctx: ExecuteContext, db: Reader, op: Operation): Promise<{ drafts: Parameters<FactLedger["add"]>[2]; meta: ComparisonMeta[] }> {
  const args = op.args as Record<string, string>;
  const meta = async (key = "comparisonId") => (args[key] ? await loadMeta(db, ctx.session.workspaceId, args[key]) : null);
  const lang = ctx.language;
  switch (op.tool) {
    case "calculateScenarios": {
      const m = await meta();
      const overrides = (op.args as { quantityOverrides?: { requestLineId: string; quantity: string }[] }).quantityOverrides ?? [];
      return m ? { drafts: scenarioFacts(op.data as ScenarioResult[], m, "derived", lang, overrides), meta: [m] } : { drafts: [], meta: [] };
    }
    case "getComparisonSummary": {
      const m = await meta();
      const { scenarios, savings } = op.data as { scenarios: ScenarioResult[]; savings: Saving[] };
      return m ? { drafts: [...scenarioFacts(scenarios, m, "authoritative", lang), ...savingFacts(savings, scenarios, m, lang)], meta: [m] } : { drafts: [], meta: [] };
    }
    case "compareSuppliers": {
      const m = await meta();
      return m ? { drafts: supplierFacts(op.data as SupplierResult[], m, lang), meta: [m] } : { drafts: [], meta: [] };
    }
    case "getEligibleOffers": {
      const m = await meta();
      return m ? { drafts: lineFacts(op.data as { requestLineId: string; eligible: LineOption[] }[], m, lang), meta: [m] } : { drafts: [], meta: [] };
    }
    case "compareSnapshots": {
      const [b, c] = [await meta("baseComparisonId"), await meta()];
      return b && c ? { drafts: deltaFacts(op.data as SnapshotDelta, b, c, lang), meta: [c, b] } : { drafts: [], meta: [] };
    }
    case "explainMissingInformation": {
      const m = await meta();
      return { drafts: [countFact(missingLabel(lang), (op.data as { missing: unknown[] }).missing.length, m?.comparisonId)], meta: m ? [m] : [] };
    }
    default:
      return { drafts: [], meta: [] };
  }
}

const ERROR_TEXT: Record<string, string> = {
  invalid_input: "invalid_arguments", unavailable: "not_found_or_not_authorized", execution_failed: "execution_failed",
  response_limit: "result_too_large", out_of_scope: "not_found_or_not_authorized", unknown_tool: "unknown_tool",
};

/**
 * Runs one model-requested tool call. Validation, scope and execution errors
 * come back as data for the model (never as exceptions), and are identical for
 * "does not exist" and "not yours" so ids cannot be probed.
 */
export async function executeTool(ctx: ExecuteContext, call: { id: string; name: string; arguments: unknown }): Promise<Operation> {
  const started = performance.now();
  const op: Operation = { operationId: randomUUID(), callId: call.id, tool: call.name, args: call.arguments, ok: false, facts: [], meta: [], ms: 0 };
  const fail = (code: string) => Object.assign(op, { ok: false, error: ERROR_TEXT[code] ?? code, ms: performance.now() - started });
  const contract = TOOL_CONTRACTS[call.name];
  if (!contract) return fail("unknown_tool");
  const parsed = contract.input.safeParse(call.arguments ?? {});
  if (!parsed.success) return fail("invalid_input");
  try {
    return await readSnapshot(getDb(), async (db) => {
      await db.execute(sql`set local statement_timeout = '3s'`);
      const scoped = await enforceScope(db, ctx.session, ctx.scope, call.name, parsed.data as Record<string, unknown>);
      if (!scoped.ok) return fail("out_of_scope");
      op.args = scoped.args;
      if (call.name in NEW_TOOLS) {
        const a = scoped.args as Record<string, string>;
        if (call.name === "getProjectOverview") op.data = await projectOverview(db, ctx.session, a.projectId);
        else if (call.name === "getComparisonSummary") op.data = await comparisonSummary(db, ctx.session, a.comparisonId);
        else {
          const [base, current] = [await readComparison(ctx.session.workspaceId, a.baseComparisonId, db), await readComparison(ctx.session.workspaceId, a.comparisonId, db)];
          op.data = base && current ? { base: { id: base.id, asOf: base.input.asOf, createdAt: base.createdAt }, current: { id: current.id, asOf: current.input.asOf, createdAt: current.createdAt }, ...snapshotDelta(base.result, current.result) } : null;
        }
        if (op.data === null) return fail("unavailable");
      } else {
        // Registry tools open their own read-only snapshot with the session's workspace.
        const result = await runCopilotTool(ctx.session, call.name, scoped.args, { correlationId: ctx.traceId, record: ctx.telemetry });
        if (!result.ok) return fail(result.error);
        op.operationId = result.operationId;
        op.data = result.data;
      }
      op.ok = true;
      const { drafts, meta } = await factsFor(ctx, db, op);
      op.meta = meta;
      op.facts = ctx.ledger.add(call.name, op.operationId, drafts).added;
      op.ms = performance.now() - started;
      return op;
    });
  } catch {
    return fail("execution_failed");
  }
}

/** A fact as the model sees it: the value and, for money, what it represents (so it can pick the value that answers the question). */
export function factForModel(f: Fact) {
  const s = f.semantics;
  if (!s) return { id: f.id, label: f.label, value: f.display };
  // Defaults are left out to keep results inside the tool-result budget: snapshot latest, calculation verified, no constraints.
  const c = s.constraints;
  const constrained = c && (c.maxSuppliers !== null || c.excludeSupplierIds.length || c.onlySupplierIds || c.quantityOverrides.length);
  return {
    id: f.id, label: f.label, value: f.display, kind: s.valueKind, vat: s.vat,
    ...(s.snapshot !== "latest" ? { snapshot: s.snapshot } : {}), ...(f.scope.scenarioId ? { scenario: f.scope.scenarioId } : {}),
    ...(s.supplierIds.length ? { suppliers: s.supplierIds } : {}), ...(s.requestLineId ? { requestLineId: s.requestLineId } : {}),
    ...(s.component ? { component: s.component } : {}),
    ...(["supplier_total", "partial_supplier_subtotal", "lower_bound"].includes(s.valueKind) ? { coverage: `${s.coverage.lines}/${s.coverage.of}` } : {}),
    ...(s.calculation !== "verified" ? { calculation: s.calculation } : {}),
    ...(s.optimality === "optimal" || s.optimality === "not_proven_optimal" ? { optimality: s.optimality } : {}),
    ...(s.excluded.length && s.valueKind !== "line_total" && s.valueKind !== "unit_price" && s.valueKind !== "cost_component" ? { notIncluded: s.excluded } : {}),
    ...(constrained ? { constraints: c } : {}),
  };
}

/** What the model sees for an operation: facts first (so truncation never drops them), then the data. */
export function renderForModel(op: Operation, maxChars: number) {
  if (!op.ok) return JSON.stringify({ operationId: op.operationId, error: op.error });
  const contract = TOOL_CONTRACTS[op.tool];
  const head = { operationId: op.operationId, authority: contract.authority, facts: op.facts.map(factForModel) };
  const data = JSON.stringify(op.data);
  const room = Math.max(0, maxChars - JSON.stringify(head).length - 64);
  return JSON.stringify({ ...head, ...(data.length > room ? { truncated: true, data: data.slice(0, room) } : { data: op.data }) });
}
