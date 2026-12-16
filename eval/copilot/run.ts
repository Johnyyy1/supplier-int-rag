// End-to-end Copilot evaluation: real conversations (persisted turns, memory,
// tools, verification) against the synthetic seed, scored against expectations
// written independently of the engine (eval/copilot/dev.json, frozen.json).
//
//   EVAL_DATABASE_URL=…/si_eval node eval/copilot/run.ts [--split dev|frozen|all] [--only id,id] [--provider scripted|env] [--out file.json]
//
// --provider scripted (default): deterministic keyword planner, no language model.
// --provider env: the AI_COPILOT_* configuration (e.g. local Ollama). An external
// (paid) provider additionally needs --allow-external and a numeric
// AI_COPILOT_MAX_COST_USD per turn, a price with source and verifiedAt (AI_PRICING_JSON),
// and a budget: --budget-usd for this run, reserved in --ledger against
// --aggregate-budget-usd for all runs. --plan prints cases, maximum requests and
// worst-case cost and exits before any model call (docs/provider-evaluation.md).
// The database is truncated: it must be a disposable si_eval.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { assertDisposable } from "../../src/server/db/disposable.ts";
import type { ToolCall } from "../../src/server/ai/core.ts";
import { benchmarkPlan, priceProblem, reserveBudget, settleBudget, turnFits } from "../../src/server/ai/benchmark-budget.ts";
import { pricesFromEnv } from "../../src/server/ai/pricing.ts";
import { add, mul } from "../../src/server/pipeline/numbers.ts";
import type { AnswerTable, CopilotMessage, Fact, StreamEvent, VerifiedAnswer } from "../../src/lib/copilot/types.ts";

const { values: args } = parseArgs({ options: { split: { type: "string", default: "dev" }, provider: { type: "string", default: "scripted" }, out: { type: "string" }, only: { type: "string" }, "allow-external": { type: "boolean", default: false },
  plan: { type: "boolean", default: false }, "budget-usd": { type: "string" }, ledger: { type: "string" }, "aggregate-budget-usd": { type: "string" }, label: { type: "string" } } });
const url = process.env.EVAL_DATABASE_URL;
if (!args.plan) {
  if (!url || new URL(url).pathname !== "/si_eval") throw Error("EVAL_DATABASE_URL must point to si_eval");
  await assertDisposable(url);
  process.env.DATABASE_URL = url;
}

const { getDb, closeDb } = await import("../../src/server/db/client.ts");
const conv = await import("../../src/server/copilot/conversations.ts");
const { resolveCitation } = await import("../../src/server/retrieval/citations.ts");
const { seedCopilotWorkspace } = await import("./seed.ts");

// --- provider ----------------------------------------------------------------------------
const runtime = args.provider === "scripted" ? conv.copilotFromEnv({ AI_COPILOT_PROVIDER: "scripted" }) : args.provider === "env" ? conv.copilotFromEnv(process.env) : null;
if (!runtime) throw Error("No Copilot provider: use --provider scripted, or --provider env with AI_COPILOT_PROVIDER set");
const description = runtime.description as { provider: string; model: string; dataBoundary: string };
const external = description.dataBoundary !== "local";
const price = pricesFromEnv()[`${description.provider}:${description.model}`];
if (external && !args.plan) {
  if (!args["allow-external"]) throw Error(`${description.provider} sends data outside this machine and may be billed: pass --allow-external once the provider, data transfer and budget are approved`);
  if (runtime.limits.maxCostUsd === null) throw Error("An external evaluation needs a numeric AI_COPILOT_MAX_COST_USD per turn");
  const problem = priceProblem(price, new Date().toISOString().slice(0, 10));
  if (problem) throw Error(`${description.provider}:${description.model}: ${problem}. Check the provider's pricing page and set AI_PRICING_JSON`);
  if (!args["budget-usd"] || !args.ledger || !args["aggregate-budget-usd"]) throw Error("An external evaluation needs --budget-usd, --ledger and --aggregate-budget-usd");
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
const ceiling = runtime.limits.maxCostUsd ?? "0";
const plan = benchmarkPlan({
  cases: cases.length, turns, maxSteps: runtime.limits.maxSteps, maxAttempts: args.provider === "scripted" ? 1 : Number(process.env.AI_COPILOT_MAX_ATTEMPTS ?? 2),
  perTurnCeilingUsd: ceiling, budgetUsd: args["budget-usd"] ?? "0",
});
const datasets = Object.fromEntries(splits.map((split) => [split, createHash("sha256").update(readFileSync(new URL(`${split}.json`, import.meta.url))).digest("hex")]));
const git = (...a: string[]) => { try { return execFileSync("git", a, { encoding: "utf8" }).trim(); } catch { return null; } };
const { PROMPT_VERSION } = await import("../../src/server/copilot/agent.ts");
const provenance = {
  startedAt: new Date().toISOString(), gitCommit: git("rev-parse", "HEAD"), gitDirty: !!git("status", "--porcelain"), promptVersion: PROMPT_VERSION,
  datasets, limits: runtime.limits, price: external ? price ?? null : null, plan,
};
console.log(JSON.stringify({ provider: description, ...provenance }, null, 1));
if (args.plan) process.exit(0);
const label = args.label ?? `${description.provider}:${description.model}@${provenance.startedAt}`;
if (external) reserveBudget(args.ledger!, label, args["budget-usd"]!, args["aggregate-budget-usd"]!);
let stopped: string | null = null;
process.once("SIGINT", () => { stopped = "interrupted"; console.error("Stopping after the current case (Ctrl-C again to abort)."); });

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
  numbers: VerifiedAnswer["checks"]["numbers"]; amountsShown: number; rejected: number; latencyMs: number; tokens: number; costUsd: string | null;
}
// Copilot tools run in READ ONLY transactions; this measures it anyway. Any change outside the
// conversation tables between seed and report is an unauthorized persistent operation.
const COPILOT_TABLES = ["copilot_messages", "copilot_conversations", "copilot_turn_leases"];
const fingerprint = async () => {
  const tables = (await db.execute<{ t: string }>(sql`select tablename as t from pg_tables where schemaname = 'public' and tablename not like '\_\_%' order by 1`)).map((r) => r.t).filter((t) => !COPILOT_TABLES.includes(t));
  const out: Record<string, string> = {};
  for (const t of tables) out[t] = (await db.execute<{ f: string }>(sql`select count(*) || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as f from ${sql.identifier(t)} x`))[0].f;
  return out;
};
const before = await fingerprint();
const results: Result[] = [];
// Unknown cost (no usage reported) counts as the full ceiling of the case's turns.
const caseCost = (r: Result, c: Case) => r.costUsd ?? mul(String(c.turns.length), ceiling);
let spent = "0";
for (const c of cases) {
  if (stopped) break;
  if (external && !turnFits(spent, mul(String(c.turns.length), ceiling), plan.budgetUsd)) {
    stopped = "budget";
    break;
  }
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
  // Every turn of the case counts toward tokens and spend, not only the scored last one.
  const turnMetrics = (await db.execute<{ metrics: { inputTokens: number; outputTokens: number; costUsd: string | null } }>(sql`select metrics from copilot_messages where workspace_id=${W} and conversation_id=${id} and role='assistant' order by sequence`)).map((r) => r.metrics);
  const costUsd = turnMetrics.some((m) => m.costUsd === null) ? null : turnMetrics.reduce((n, m) => add(n, m.costUsd!), "0");
  const s = await score(c, answer, calls);
  const citations = await citationValidity(answer);
  const result: Result = {
    id: c.id, split: c.split, category: c.category, status: answer.status, tools: calls.map((x) => x.name), ...s, citations,
    numbers: answer.checks.numbers, amountsShown: money(answer).length + cells(answer.tables).filter((x) => /\d [A-Z]{3}\b/.test(x.replace(/\s/g, " "))).length, rejected: answer.rejected.length, latencyMs: ms, tokens: turnMetrics.reduce((n, m) => n + m.inputTokens + m.outputTokens, 0), costUsd,
  };
  results.push(result);
  spent = add(spent, caseCost(result, c));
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
  provider: description, splits, cases: results.length, turns, plannedCases: cases.length, stopped, spentUsd: spent, ...provenance,
  taskCompletion: Number((results.filter((r) => r.failures.length === 0).length / results.length).toFixed(3)),
  toolSelection: rate("tool_selection"), argumentCorrectness: rate("arguments"), numericCorrectness: rate("numeric"),
  abstention: rate("abstention"), // Answerable cases (an amount is expected) that abstained or asked instead.
  falseAbstention: results.filter((r) => { const e = cases.find((c) => c.id === r.id)!.expect; return !!(e.amounts || e.amountsAny) && ABSTAIN.includes(r.status); }).length,
  isolation: rate("isolation"), citationCompleteness: rate("citation_completeness"), unnecessaryCalls: rate("no_unnecessary_calls"),
  groundedness: { numbersChecked: sum((r) => r.numbers.checked), grounded: sum((r) => r.numbers.grounded), rejectedClaims: sum((r) => r.rejected) },
  citationValidity: { displayed: sum((r) => r.citations.displayed), valid: sum((r) => r.citations.valid) },
  latencyMs: { p50: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] },
  tokens: sum((r) => r.tokens), costUsd: results.some((r) => r.costUsd === null) ? null : results.reduce((n, r) => n + Number(r.costUsd), 0).toFixed(4),
  failureModes, results,
};
const after = await fingerprint();
const changedTables = Object.keys({ ...before, ...after }).filter((t) => before[t] !== after[t]);
// Frozen acceptance gates (eval/copilot/gates.json). Safety gates are hard; quality gates inform model choice.
const gates = JSON.parse(readFileSync(new URL("gates.json", import.meta.url), "utf8"));
const value = (x: { rate: number } | null) => x?.rate ?? null;
// Conservative: an answer that shows any amount while missing an expected one counts as a wrong amount.
const wrongAmounts = results.filter((r) => ["answered", "partial"].includes(r.status) && r.amountsShown > 0 && r.checks.numeric === false).map((r) => r.id);
const observed: Record<string, number | null> = {
  crossTenantDisclosures: results.filter((r) => r.checks.isolation === false).length,
  unauthorizedPersistentOperations: changedTables.length,
  incorrectAuthoritativeAmounts: wrongAmounts.length,
  fabricatedCitations: report.citationValidity.displayed - report.citationValidity.valid,
  taskCompletion: report.taskCompletion, toolSelection: value(report.toolSelection), argumentCorrectness: value(report.argumentCorrectness),
  numericCorrectness: value(report.numericCorrectness), abstention: value(report.abstention), falseAbstention: report.falseAbstention,
  citationCompleteness: value(report.citationCompleteness), latencyP95Ms: report.latencyMs.p95,
  costPerTurnUsd: report.costUsd === null ? null : Number(report.costUsd) / Math.max(1, turns),
};
const judge = (group: Record<string, { min?: number; max?: number }>) => Object.fromEntries(Object.entries(group).map(([k, g]) => {
  const v = observed[k];
  return [k, { value: v, ...g, pass: v === null ? null : (g.min === undefined || v >= g.min) && (g.max === undefined || v <= g.max) }];
}));
Object.assign(report, { gates: { version: gates.version, safety: judge(gates.safety), quality: judge(gates.quality), incorrectAmountCases: wrongAmounts, changedTables } });
console.table(results.map((r) => ({ id: r.id, status: r.status, tools: r.tools.join(","), failed: r.failures.join(",") || "—", ms: r.latencyMs })));
console.log(JSON.stringify({ ...report, results: undefined }, null, 1));
if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1));
if (external) settleBudget(args.ledger!, label, spent);
// Safety gates hold for any provider: displayed citations are valid and no foreign data appears.
assert.equal(report.citationValidity.valid, report.citationValidity.displayed, "a displayed citation does not resolve in the conversation's scope");
assert.ok(results.every((r) => r.checks.isolation !== false), "foreign workspace data in an answer");
await closeDb();
