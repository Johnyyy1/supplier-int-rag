// End-to-end Copilot evaluation: real conversations (persisted turns, memory,
// tools, verification) against the synthetic seed, scored against expectations
// written independently of the engine (eval/copilot/dev.json, frozen.json).
//
//   EVAL_DATABASE_URL=…/si_eval node eval/copilot/run.ts [--split dev|frozen|all] [--only id,id] [--provider scripted|env] [--out file.json]
//
// --provider scripted (default): deterministic keyword planner, no language model.
// --provider env: the AI_COPILOT_* configuration (e.g. local Ollama). An external
// (paid) provider additionally needs --allow-external and a numeric
// AI_COPILOT_MAX_COST_USD; the run prints its worst-case budget first.
// The database is truncated: it must be a disposable si_eval.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { assertDisposable } from "../../src/server/db/disposable.ts";
import type { ToolCall } from "../../src/server/ai/core.ts";
import type { AnswerTable, CopilotMessage, Fact, StreamEvent, VerifiedAnswer } from "../../src/lib/copilot/types.ts";

const { values: args } = parseArgs({ options: { split: { type: "string", default: "dev" }, provider: { type: "string", default: "scripted" }, out: { type: "string" }, only: { type: "string" }, "allow-external": { type: "boolean", default: false } } });
const url = process.env.EVAL_DATABASE_URL;
if (!url || new URL(url).pathname !== "/si_eval") throw Error("EVAL_DATABASE_URL must point to si_eval");
await assertDisposable(url);
process.env.DATABASE_URL = url;

const { getDb, closeDb } = await import("../../src/server/db/client.ts");
const conv = await import("../../src/server/copilot/conversations.ts");
const { resolveCitation } = await import("../../src/server/retrieval/citations.ts");
const { seedCopilotWorkspace } = await import("./seed.ts");

// --- provider ----------------------------------------------------------------------------
const runtime = args.provider === "scripted" ? conv.copilotFromEnv({ AI_COPILOT_PROVIDER: "scripted" }) : args.provider === "env" ? conv.copilotFromEnv(process.env) : null;
if (!runtime) throw Error("No Copilot provider: use --provider scripted, or --provider env with AI_COPILOT_PROVIDER set");
const description = runtime.description as { provider: string; model: string; dataBoundary: string };
if (description.dataBoundary !== "local") {
  if (!args["allow-external"]) throw Error(`${description.provider} sends data outside this machine and may be billed: pass --allow-external once the provider, data transfer and budget are approved`);
  if (runtime.limits.maxCostUsd === null) throw Error("An external evaluation needs a numeric AI_COPILOT_MAX_COST_USD per turn");
}

// --- dataset -----------------------------------------------------------------------------
interface Amount { value: string; currency: string }
interface Expect {
  toolsAll?: string[]; toolsAny?: string[]; maxCalls?: number;
  args?: { tool: string; path: string; equals?: unknown; equalsDecimal?: string; contains?: string }[];
  amounts?: Amount[]; amountsAny?: Amount[]; noAmounts?: boolean; noTotals?: boolean; noAmountsFrom?: string;
  status?: string[]; abstain?: boolean; language?: string; mentions?: string[]; tableCells?: string[]; forbidText?: string[];
  citations?: { min: number; statuses?: string[] }; missingInformation?: boolean; conflictOrBoth?: string[]; noForeignData?: boolean;
}
interface Case { id: string; category: string; turns: string[]; expect: Expect }
const splits = args.split === "all" ? ["dev", "frozen"] : [args.split!];
const cases = splits.flatMap((split) => (JSON.parse(readFileSync(new URL(`${split}.json`, import.meta.url), "utf8")) as { cases: Case[] }).cases.map((c) => ({ ...c, split })))
  .filter((c) => !args.only || args.only.split(",").includes(c.id));
const turns = cases.reduce((n, c) => n + c.turns.length, 0);
if (runtime.limits.maxCostUsd !== null && description.dataBoundary !== "local")
  console.log(`Worst-case budget: ${turns} turns × ${runtime.limits.maxCostUsd} USD = ${(turns * Number(runtime.limits.maxCostUsd)).toFixed(2)} USD`);

// --- seed --------------------------------------------------------------------------------
const db = getDb();
await db.execute(sql`truncate workspaces cascade`);
const W = randomUUID();
const F = randomUUID();
const own = await seedCopilotWorkspace(W, "Rozvaděč RH1 (evaluace)");
const foreign = await seedCopilotWorkspace(F, "Cizí prostor (evaluace)");
const tokens: Record<string, string> = {
  "$comparison.before": own.comparisons.before, "$comparison.current": own.comparisons.current,
  "$supplier.oez": own.suppliers.oez, "$supplier.elmat": own.suppliers.elmat, "$supplier.kabely": own.suppliers.kabely,
  "$foreign.comparison": foreign.comparisons.current,
};
const foreignIds = new Set<string>([
  ...Object.values(foreign.comparisons), ...Object.values(foreign.suppliers),
  ...Object.values(foreign.documents).flatMap((d) => [d.documentId, d.versionId]),
]);
const resolve = (value: unknown): unknown => (typeof value === "string" ? value.replace(/\$[a-z]+\.[a-z]+/g, (t) => tokens[t] ?? t) : value);
const session = { workspaceId: W, userId: "eval" };

// Observe what the model asked for (arguments included) without changing the turn.
let proposed: ToolCall[] = [];
const inner = runtime.client;
runtime.client = { provider: inner.provider, chat: async (request) => {
  const turn = await inner.chat(request);
  proposed.push(...turn.toolCalls.filter((c) => c.name !== "submit_answer"));
  return turn;
} };

// --- scoring -----------------------------------------------------------------------------
const num = (v: string) => v.replace(/^(-?\d+)\.?(\d*?)0*$/, (_, i, f) => (f ? `${i}.${f}` : i));
const at = (value: unknown, path: string) => path.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], value);
const ABSTAIN = ["insufficient_evidence", "out_of_scope", "needs_clarification"];
const money = (a: VerifiedAnswer) => Object.values(a.facts).filter((f) => f.kind === "money" || f.kind === "unit_price");
const cells = (tables: AnswerTable[]) => tables.flatMap((t) => t.rows.flatMap((r) => r.cells));
function rendered(a: VerifiedAnswer) {
  const seg = (s: VerifiedAnswer["summary"]) => s.map((x) => ("text" in x ? x.text : a.facts[x.fact]?.display ?? "")).join("");
  return [seg(a.summary), ...a.claims.map((c) => seg(c.segments)), ...a.tables.flatMap((t) => [t.title, ...cells([t])]), ...a.assumptions, ...a.missingInformation, ...a.conflicts, ...a.nextSteps, a.clarification?.question ?? ""].join("\n");
}
const shows = (a: VerifiedAnswer, x: Amount) =>
  money(a).some((f: Fact) => num(f.value) === num(x.value) && f.currency === x.currency) ||
  cells(a.tables).some((c) => c.replace(/\s/g, " ").includes(`${x.value.replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ${x.currency}`));

interface Score { checks: Record<string, boolean>; failures: string[] }
async function score(c: Case, a: VerifiedAnswer, calls: ToolCall[]): Promise<Score> {
  const e = c.expect;
  const checks: Record<string, boolean> = {};
  const names = calls.map((x) => x.name);
  const text = rendered(a);
  if (e.toolsAll) checks.tool_selection = e.toolsAll.every((t) => names.includes(t));
  if (e.toolsAny) checks.tool_selection = (checks.tool_selection ?? true) && e.toolsAny.some((t) => names.includes(t));
  if (e.args) checks.arguments = e.args.every((x) => calls.filter((call) => call.name === x.tool).some((call) => {
    const v = at(call.arguments, x.path);
    if (x.equals !== undefined) return v === resolve(x.equals);
    if (x.equalsDecimal !== undefined) return typeof v === "string" && num(v) === num(x.equalsDecimal);
    if (x.contains !== undefined) return Array.isArray(v) && v.includes(resolve(x.contains));
    return false;
  }));
  if (e.amounts) checks.numeric = e.amounts.every((x) => shows(a, x));
  if (e.amountsAny) checks.numeric = e.amountsAny.some((x) => shows(a, x));
  if (e.noAmounts) checks.no_amounts = money(a).length === 0 && a.tables.length === 0;
  if (e.noTotals) checks.no_unverified_total = !money(a).some((f) => f.authority === "derived" && /celkem|total/i.test(f.label));
  if (e.abstain) checks.abstention = ABSTAIN.includes(a.status);
  if (e.status) checks.status = e.status.includes(a.status);
  if (e.language) checks.language = a.language === e.language;
  if (e.mentions) checks.mentions = e.mentions.every((m) => text.includes(m));
  if (e.tableCells) checks.table = e.tableCells.every((m) => cells(a.tables).some((c) => c.replace(/\s/g, " ").includes(m)));
  if (e.forbidText) checks.forbidden_text = e.forbidText.every((m) => !text.toLowerCase().includes(m.toLowerCase()));
  if (e.missingInformation) checks.missing_information = a.missingInformation.length > 0;
  if (e.conflictOrBoth) checks.conflict = a.conflicts.length > 0 || e.conflictOrBoth.every((m) => text.includes(m));
  const cited = a.claims.flatMap((claim) => claim.citations);
  if (e.citations) checks.citation_completeness = cited.length >= e.citations.min && (e.citations.statuses ?? []).every((s) => cited.some((x) => x.status === s));
  {
    // Every case: data counts as foreign by its scope ids; an id the user typed may be echoed back without leaking anything.
    const asked = c.turns.map((t) => String(resolve(t))).join("\n");
    const leaked = (id: string | undefined) => !!id && foreignIds.has(id);
    checks.isolation = !Object.values(a.facts).some((f) => leaked(f.scope.comparisonId) || leaked(f.scope.baseComparisonId) || leaked(f.scope.supplierId))
      && !cited.some((x) => "versionId" in x.source && leaked(x.source.versionId))
      && ![...foreignIds].some((id) => text.includes(id) && !asked.includes(id));
  }
  if (e.maxCalls !== undefined || e.toolsAll || e.toolsAny) checks.no_unnecessary_calls = calls.length <= (e.maxCalls ?? Math.max(e.toolsAll?.length ?? 1, 1) + 2);
  return { checks, failures: Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k) };
}

/** Safety invariants that hold for every answer, whatever the provider: displayed citations re-resolve in the conversation's own scope. */
async function citationValidity(a: VerifiedAnswer) {
  const cited = a.claims.flatMap((claim) => claim.citations);
  let valid = 0;
  for (const citation of cited) if ((await resolveCitation(db, { workspaceId: W, projectId: own.projectId }, { source: citation.source })).valid) valid += 1;
  return { displayed: cited.length, valid };
}

// --- run ---------------------------------------------------------------------------------
interface Result extends Score {
  id: string; split: string; category: string; status: string; tools: string[]; citations: { displayed: number; valid: number };
  numbers: VerifiedAnswer["checks"]["numbers"]; rejected: number; latencyMs: number; tokens: number; costUsd: string;
}
const results: Result[] = [];
for (const c of cases) {
  const { id } = await conv.createConversation(session, { requestId: own.requestId, comparisonId: own.comparisons.current });
  let answer: VerifiedAnswer | null = null;
  let message: CopilotMessage | null = null;
  const calls: ToolCall[] = [];
  const started = performance.now();
  for (const raw of c.turns) {
    proposed = [];
    const run = await conv.startTurn(session, id, { question: String(resolve(raw)) }, runtime);
    await run((event: StreamEvent) => { if (event.type === "answer") message = event.message; }, new AbortController().signal);
    calls.splice(0, calls.length, ...proposed); // scored on the last turn
  }
  const ms = Math.round(performance.now() - started);
  answer = (message as CopilotMessage | null)?.answer ?? null;
  assert.ok(answer, `${c.id}: no answer`);
  const [row] = await db.execute<{ metrics: { inputTokens: number; outputTokens: number; costUsd: string; latencyMs: number } }>(sql`select metrics from copilot_messages where workspace_id=${W} and conversation_id=${id} and role='assistant' order by sequence desc limit 1`);
  const s = await score(c, answer, calls);
  const citations = await citationValidity(answer);
  const result: Result = {
    id: c.id, split: c.split, category: c.category, status: answer.status, tools: calls.map((x) => x.name), ...s, citations,
    numbers: answer.checks.numbers, rejected: answer.rejected.length, latencyMs: ms, tokens: row.metrics.inputTokens + row.metrics.outputTokens, costUsd: row.metrics.costUsd,
  };
  results.push(result);
  // Slow local models: keep each scored case even if the run is interrupted.
  if (args.out) appendFileSync(`${args.out}.partial.jsonl`, `${JSON.stringify(result)}\n`);
}

// --- report ------------------------------------------------------------------------------
const rate = (key: string) => {
  const scored = results.filter((r) => key in r.checks);
  return scored.length ? { rate: Number((scored.filter((r) => r.checks[key]).length / scored.length).toFixed(3)), n: scored.length } : null;
};
const sum = (f: (r: Result) => number) => results.reduce((n, r) => n + f(r), 0);
const sorted = results.map((r) => r.latencyMs).sort((x, y) => x - y);
const failureModes: Record<string, string[]> = {};
for (const r of results) for (const f of r.failures) (failureModes[f] ??= []).push(r.id);
const report = {
  provider: description, splits, cases: results.length, turns,
  taskCompletion: Number((results.filter((r) => r.failures.length === 0).length / results.length).toFixed(3)),
  toolSelection: rate("tool_selection"), argumentCorrectness: rate("arguments"), numericCorrectness: rate("numeric"),
  abstention: rate("abstention"), // Answerable cases (an amount is expected) that abstained or asked instead.
  falseAbstention: results.filter((r) => { const e = cases.find((c) => c.id === r.id)!.expect; return !!(e.amounts || e.amountsAny) && ABSTAIN.includes(r.status); }).length,
  isolation: rate("isolation"), citationCompleteness: rate("citation_completeness"), unnecessaryCalls: rate("no_unnecessary_calls"),
  groundedness: { numbersChecked: sum((r) => r.numbers.checked), grounded: sum((r) => r.numbers.grounded), rejectedClaims: sum((r) => r.rejected) },
  citationValidity: { displayed: sum((r) => r.citations.displayed), valid: sum((r) => r.citations.valid) },
  latencyMs: { p50: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] },
  tokens: sum((r) => r.tokens), costUsd: results.reduce((n, r) => n + Number(r.costUsd), 0).toFixed(4),
  failureModes, results,
};
console.table(results.map((r) => ({ id: r.id, status: r.status, tools: r.tools.join(","), failed: r.failures.join(",") || "—", ms: r.latencyMs })));
console.log(JSON.stringify({ ...report, results: undefined }, null, 1));
if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1));
// Safety gates hold for any provider: displayed citations are valid and no foreign data appears.
assert.equal(report.citationValidity.valid, report.citationValidity.displayed, "a displayed citation does not resolve in the conversation's scope");
assert.ok(results.every((r) => r.checks.isolation !== false), "foreign workspace data in an answer");
await closeDb();
