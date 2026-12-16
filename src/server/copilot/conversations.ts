import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { membershipRole, type Session } from "../auth.ts";
import { createChatClient, type ChatClient } from "../ai/client.ts";
import { describeWorkload, workloadFromEnv } from "../ai/config.ts";
import { ProviderError } from "../ai/core.ts";
import { pricesFromEnv } from "../ai/pricing.ts";
import { getDb, schema } from "../db/client.ts";
import { pragueDate } from "../procurement/inputs.ts";
import { isUuid, RequestError } from "../records.ts";
import type { ConversationSummary, CopilotMessage, StreamEvent, VerifiedAnswer } from "../../lib/copilot/types.ts";
import { answerText, DEFAULT_LIMITS, runCopilot, type Limits, type Memory, type ResolvedScope } from "./agent.ts";
import { scriptedProvider } from "./scripted.ts";
import { readSnapshot } from "../matching/service.ts";
import { CitationInput, resolveCitation } from "../retrieval/citations.ts";
import { commitTurn, keepAlive, leaseSettings, releaseTurn, reserveTurn } from "./lease.ts";

/**
 * Conversations are owned by one user in one workspace. Every read and write
 * filters on both, and a foreign or missing id is the same 404. The pinned
 * scope is resolved from ids the application checked, never from model output.
 */

const { copilotConversations: conversations, copilotMessages: messages } = schema;
const NOT_FOUND = "Konverzace neexistuje.";
type Env = Record<string, string | undefined>;

export const CreateInput = z.object({
  projectId: z.uuid().optional(), requestId: z.uuid().optional(), comparisonId: z.uuid().optional(), documentId: z.uuid().optional(),
}).strict();
export const QuestionInput = z.object({
  question: z.string().trim().min(1).max(2000).refine((v) => !v.includes("\0")),
  /** Client idempotency key: a retry with the same key replays the stored answer instead of paying again. */
  requestKey: z.uuid().optional(),
}).strict();

/** Resolves and authorizes the scope ids; all must belong to the workspace and to one project. */
export async function resolveContext(session: Session, raw: unknown) {
  const input = CreateInput.safeParse(raw ?? {});
  if (!input.success) throw new RequestError(400, "Neplatný kontext konverzace.");
  const { requestId, comparisonId, documentId } = input.data;
  const db = getDb();
  const w = session.workspaceId;
  const projects = new Set<string>();
  if (input.data.projectId) projects.add(input.data.projectId);
  const one = async <T,>(query: ReturnType<typeof sql>) => (await db.execute<T & Record<string, unknown>>(query))[0] ?? null;
  const request = requestId ? await one<{ project_id: string }>(sql`select project_id from procurement_requests where workspace_id=${w} and id=${requestId}`) : null;
  const comparison = comparisonId ? await one<{ project_id: string; request_id: string }>(sql`select r.project_id,c.request_id from procurement_comparisons c join procurement_requests r on r.id=c.request_id and r.workspace_id=c.workspace_id where c.workspace_id=${w} and c.id=${comparisonId}`) : null;
  const document = documentId ? await one<{ project_id: string }>(sql`select project_id from documents where workspace_id=${w} and id=${documentId} and deleted_at is null`) : null;
  if ((requestId && !request) || (comparisonId && !comparison) || (documentId && !document)) throw new RequestError(404, "Kontext neexistuje.");
  for (const row of [request, comparison, document]) if (row) projects.add(row.project_id);
  if (comparison && requestId && comparison.request_id !== requestId) throw new RequestError(400, "Porovnání nepatří k požadavku.");
  if (projects.size > 1) throw new RequestError(400, "Kontext patří k různým projektům.");
  const projectId = [...projects][0] ?? null;
  if (projectId && !(await one(sql`select 1 from projects where workspace_id=${w} and id=${projectId}`))) throw new RequestError(404, "Kontext neexistuje.");
  return { projectId, context: { ...(requestId ? { requestId } : comparison ? { requestId: comparison.request_id } : {}), ...(comparisonId ? { comparisonId } : {}), ...(documentId ? { documentId } : {}) } };
}

async function owned(session: Session, id: string) {
  if (!isUuid(id)) throw new RequestError(404, NOT_FOUND);
  const [row] = await getDb().select().from(conversations).where(and(eq(conversations.workspaceId, session.workspaceId), eq(conversations.ownerId, session.userId), eq(conversations.id, id), isNull(conversations.deletedAt)));
  if (!row) throw new RequestError(404, NOT_FOUND);
  return row;
}

/** Names for the pinned ids, re-read on every turn so a deleted document or request drops out of scope. */
export async function describeScope(session: Session, row: { projectId: string | null; context: { requestId?: string; comparisonId?: string; documentId?: string } }): Promise<ResolvedScope> {
  const db = getDb();
  const w = session.workspaceId;
  const first = async <T,>(query: ReturnType<typeof sql>) => ((await db.execute<T & Record<string, unknown>>(query))[0] as T | undefined) ?? null;
  const c = row.context;
  return {
    project: row.projectId ? await first<{ id: string; name: string }>(sql`select id,name from projects where workspace_id=${w} and id=${row.projectId}`) : null,
    request: c.requestId ? await first<{ id: string; name: string }>(sql`select id,name from procurement_requests where workspace_id=${w} and id=${c.requestId}`) : null,
    comparison: c.comparisonId ? await first<{ id: string; asOf: string; createdAt: string }>(sql`select id,input->>'asOf' "asOf",created_at::text "createdAt" from procurement_comparisons where workspace_id=${w} and id=${c.comparisonId}`) : null,
    document: c.documentId ? await first<{ id: string; filename: string; supplier: string | null }>(sql`select d.id,d.filename,s.name supplier from documents d left join suppliers s on s.id=d.supplier_id where d.workspace_id=${w} and d.id=${c.documentId} and d.deleted_at is null`) : null,
  };
}

export async function createConversation(session: Session, raw: unknown) {
  const { projectId, context } = await resolveContext(session, raw);
  // Opening the Copilot from the same place twice reuses the empty conversation instead of piling up blank ones.
  const [empty] = await getDb().select({ id: conversations.id }).from(conversations).where(and(
    eq(conversations.workspaceId, session.workspaceId), eq(conversations.ownerId, session.userId), isNull(conversations.deletedAt),
    projectId ? eq(conversations.projectId, projectId) : isNull(conversations.projectId), sql`${conversations.context} = ${JSON.stringify(context)}::jsonb`,
    sql`not exists (select 1 from copilot_messages m where m.workspace_id = ${conversations.workspaceId} and m.conversation_id = ${conversations.id})`,
    // A running turn stores its question only at the end; its conversation is not empty.
    sql`not exists (select 1 from copilot_turn_leases l where l.workspace_id = ${conversations.workspaceId} and l.conversation_id = ${conversations.id})`,
  )).limit(1);
  if (empty) return { id: empty.id, reused: true };
  const [row] = await getDb().insert(conversations).values({ workspaceId: session.workspaceId, ownerId: session.userId, projectId, context, title: "Nová konverzace" }).returning();
  return { id: row.id, reused: false };
}

export async function listConversations(session: Session): Promise<ConversationSummary[]> {
  const rows = await getDb().select({ id: conversations.id, title: conversations.title, projectId: conversations.projectId, updatedAt: conversations.updatedAt })
    .from(conversations).where(and(eq(conversations.workspaceId, session.workspaceId), eq(conversations.ownerId, session.userId), isNull(conversations.deletedAt)))
    .orderBy(desc(conversations.updatedAt)).limit(100);
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

const toMessage = (m: typeof messages.$inferSelect): CopilotMessage => ({
  id: m.id, role: m.role, content: m.content, status: m.status, answer: (m.answer as VerifiedAnswer | null) ?? null, createdAt: m.createdAt.toISOString(),
});

export async function getConversation(session: Session, id: string) {
  const row = await owned(session, id);
  const list = await getDb().select().from(messages).where(and(eq(messages.workspaceId, session.workspaceId), eq(messages.conversationId, row.id))).orderBy(asc(messages.sequence)).limit(500);
  return { conversation: { id: row.id, title: row.title, projectId: row.projectId, updatedAt: row.updatedAt.toISOString() }, scope: await describeScope(session, row), messages: list.map(toMessage) };
}

export async function deleteConversation(session: Session, id: string) {
  const row = await owned(session, id);
  await getDb().update(conversations).set({ deletedAt: new Date() }).where(and(eq(conversations.workspaceId, session.workspaceId), eq(conversations.id, row.id)));
}

// --- provider ---------------------------------------------------------------------

export interface CopilotRuntime { client: ChatClient; limits: Limits; description: Record<string, unknown> }

const int = (value: string | undefined, fallback: number, label: string, max: number) => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ProviderError(`${label} must be an integer between 1 and ${max}`, "config");
  return n;
};

/**
 * The Copilot model from AI_COPILOT_* (docs/copilot.md). `scripted` is a
 * deterministic keyword planner without any language model, for browser tests
 * and offline demos; it is labeled as such in the UI and never the default.
 */
export function copilotFromEnv(env: Env = process.env): CopilotRuntime | null {
  const limits: Limits = {
    maxSteps: int(env.AI_COPILOT_MAX_STEPS, DEFAULT_LIMITS.maxSteps, "AI_COPILOT_MAX_STEPS", 12),
    maxToolCalls: int(env.AI_COPILOT_MAX_TOOL_CALLS, DEFAULT_LIMITS.maxToolCalls, "AI_COPILOT_MAX_TOOL_CALLS", 20),
    timeoutMs: int(env.AI_COPILOT_TURN_TIMEOUT_MS, DEFAULT_LIMITS.timeoutMs, "AI_COPILOT_TURN_TIMEOUT_MS", 600_000),
    maxTokens: int(env.AI_COPILOT_MAX_TOKENS, DEFAULT_LIMITS.maxTokens, "AI_COPILOT_MAX_TOKENS", 2_000_000),
    maxOutputTokens: int(env.AI_COPILOT_MAX_OUTPUT_TOKENS, DEFAULT_LIMITS.maxOutputTokens, "AI_COPILOT_MAX_OUTPUT_TOKENS", 32_000),
    maxCostUsd: env.AI_COPILOT_MAX_COST_USD === "none" ? null : env.AI_COPILOT_MAX_COST_USD ?? DEFAULT_LIMITS.maxCostUsd,
    toolResultChars: int(env.AI_COPILOT_TOOL_RESULT_CHARS, DEFAULT_LIMITS.toolResultChars, "AI_COPILOT_TOOL_RESULT_CHARS", 200_000),
    historyTurns: int(env.AI_COPILOT_HISTORY_TURNS, DEFAULT_LIMITS.historyTurns, "AI_COPILOT_HISTORY_TURNS", 20),
  };
  if (limits.maxCostUsd !== null && !/^\d+(\.\d+)?$/.test(limits.maxCostUsd)) throw new ProviderError("AI_COPILOT_MAX_COST_USD must be a decimal or none", "config");
  if (env.AI_COPILOT_PROVIDER === "scripted") {
    const provider = scriptedProvider();
    const config = { workload: "copilot" as const, primary: provider, fallbacks: [], timeoutMs: limits.timeoutMs, maxAttempts: 1 };
    return { client: createChatClient(config), limits, description: { provider: "scripted", model: provider.model, dataBoundary: "local", scripted: true } };
  }
  const config = workloadFromEnv("copilot", { ...env, AI_COPILOT_MAX_ATTEMPTS: env.AI_COPILOT_MAX_ATTEMPTS ?? "2", AI_COPILOT_TIMEOUT_MS: env.AI_COPILOT_TIMEOUT_MS ?? "90000" });
  if (!config) return null;
  const prices = pricesFromEnv(env);
  const p = config.primary;
  // A cost ceiling cannot be enforced without a price: refuse rather than run unmetered.
  if (p.dataBoundary === "external" && limits.maxCostUsd !== null && !prices[`${p.name}:${p.model}`])
    throw new ProviderError(`No price for ${p.name}:${p.model}: set AI_PRICING_JSON, or AI_COPILOT_MAX_COST_USD=none to accept an unmetered cost`, "config");
  return { client: createChatClient(config, { prices }), limits, description: { ...describeWorkload(config), scripted: false } };
}

// --- turns -----------------------------------------------------------------------------

/**
 * Validates, authorizes and reserves a turn before any response is streamed, so
 * errors keep their HTTP status. The returned function runs the turn once. A
 * request key that already has a stored answer replays it without inference.
 */
export async function startTurn(session: Session, conversationId: string, raw: unknown, runtime: CopilotRuntime, settings = leaseSettings()) {
  const input = QuestionInput.safeParse(raw);
  if (!input.success) throw new RequestError(400, "Otázka musí mít 1 až 2000 znaků.");
  const row = await owned(session, conversationId);
  const requestKey = input.data.requestKey ?? randomUUID();
  const reservation = await reserveTurn({ workspaceId: session.workspaceId, userId: session.userId, conversationId: row.id, requestKey }, settings);
  if (reservation.kind === "replay") {
    const { question, answer } = reservation;
    return async (emit: (e: StreamEvent) => void) => {
      emit({ type: "accepted", messageId: question.id, traceId: answer.traceId ?? randomUUID() });
      emit({ type: "answer", message: toMessage(answer) });
    };
  }
  const { lease } = reservation;
  return async (emit: (e: StreamEvent) => void, signal: AbortSignal) => {
    const lost = new AbortController();
    const stop = keepAlive(lease, () => lost.abort());
    try {
      const db = getDb();
      const history = await db.select().from(messages).where(and(eq(messages.workspaceId, session.workspaceId), eq(messages.conversationId, row.id), eq(messages.status, "complete")))
        .orderBy(desc(messages.sequence)).limit(runtime.limits.historyTurns * 2);
      // Question and answer are written together at the end, so a crashed turn leaves nothing half-stored.
      const questionId = randomUUID();
      const traceId = randomUUID();
      emit({ type: "accepted", messageId: questionId, traceId });
      const result = await runCopilot({
        session, scope: await describeScope(session, row), question: input.data.question, client: runtime.client, limits: runtime.limits,
        history: history.reverse().map((h) => ({ role: h.role, content: h.content, memory: h.memory as Memory | null })),
        emit, signal: AbortSignal.any([signal, lost.signal]), traceId, today: pragueDate(),
      });
      // Membership is checked per request; a turn outlives its request check by up to the turn deadline. A member
      // removed meanwhile gets neither the answer nor a stored message (session users only: their ids are UUIDs).
      if (isUuid(session.userId) && !(await membershipRole(session.userId, session.workspaceId))) {
        emit({ type: "error", code: "forbidden", message: "Přístup k pracovnímu prostoru byl odebrán." });
        return;
      }
      const status = result.cancelled ? "cancelled" : result.answer.status === "failed" ? "failed" : "complete";
      // The first question names the conversation.
      const title = row.title === "Nová konverzace" ? input.data.question.replace(/\s+/g, " ").slice(0, 80) : row.title;
      const saved = await commitTurn(lease, async (tx) => {
        await tx.insert(messages).values({ id: questionId, workspaceId: session.workspaceId, conversationId: row.id, role: "user", content: input.data.question, requestKey });
        const [answer] = await tx.insert(messages).values({
          workspaceId: session.workspaceId, conversationId: row.id, role: "assistant", content: answerText(result.answer), status, requestKey,
          answer: result.answer as unknown as Record<string, unknown>, memory: result.memory as unknown as Record<string, unknown>, traceId, metrics: result.metrics as unknown as Record<string, unknown>,
        }).returning();
        await tx.update(conversations).set({ updatedAt: new Date(), title }).where(and(eq(conversations.workspaceId, session.workspaceId), eq(conversations.id, row.id)));
        return answer;
      });
      // Operational telemetry: ids, counts, timings, cost. Never the question, answer or document text.
      console.log(JSON.stringify({ event: "copilot.turn", ...result.metrics, conversationId: row.id }));
      emit({ type: "answer", message: toMessage(saved) });
    } finally {
      stop();
      await releaseTurn(lease).catch(() => undefined); // expires on its own if the database is unreachable
    }
  };
}

/** Live preview of a cited source, re-authorized against the conversation's owner and project on every request. */
export async function previewCitation(session: Session, conversationId: string, raw: unknown) {
  const row = await owned(session, conversationId);
  const parsed = CitationInput.safeParse({ source: (raw as { source?: unknown } | null)?.source });
  if (!parsed.success) throw new RequestError(400, "Neplatný zdroj.");
  const result = await readSnapshot(getDb(), async (db) => {
    await db.execute(sql`set local statement_timeout = '2s'`);
    return resolveCitation(db, { workspaceId: session.workspaceId, projectId: row.projectId ?? undefined }, parsed.data);
  });
  if (!result.valid) throw new RequestError(404, "Zdroj už není dostupný nebo k němu nemáte přístup.");
  return { status: result.status, locators: result.locators, text: result.text.slice(0, 4000), truncated: result.text.length > 4000 };
}
