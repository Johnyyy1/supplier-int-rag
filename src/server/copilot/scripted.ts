import type { ChatMessage, ChatRequest, ChatTurn, ModelProvider, ToolCall } from "../ai/core.ts";
import { TYPE_LABEL, type TermType } from "../../lib/commercial/terms.ts";

/**
 * A deterministic keyword planner that speaks the chat-provider protocol. It
 * exercises the real tools, scope checks, verification, persistence and UI
 * without any language model (browser tests, offline demos). It is not a
 * Copilot model: it understands only the phrasings below, and the UI says so.
 */

interface Result { operationId?: string; error?: string; facts?: { id: string; label: string; value: string }[]; data?: unknown }
interface Context { project?: { id: string } | null; procurementRequest?: { id: string } | null; comparison?: { id: string } | null; resolvedReference?: { supplierId: string; supplierName: string } }

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const has = (q: string, re: RegExp) => re.test(fold(q));
let calls = 0;
const call = (name: string, args: unknown): ToolCall => ({ id: `scripted_${++calls}`, name, arguments: args });

function parseTurn(messages: ChatMessage[]) {
  const start = messages.findLastIndex((m) => m.role === "user" && m.content.startsWith("Application context"));
  const user = messages[start] as Extract<ChatMessage, { role: "user" }>;
  const context = JSON.parse(user.content.split("\n")[1]) as Context;
  const question = user.content.slice(user.content.indexOf("Question:\n") + 10);
  const results = messages.slice(start + 1).filter((m) => m.role === "tool").map((m) => ({ name: (m as { name: string }).name, ...(JSON.parse(m.content) as Result) }));
  return { context, question, results };
}

function nextCall(question: string, ctx: Context, results: (Result & { name: string })[]): ToolCall | null {
  const overview = results.find((r) => r.name === "getProjectOverview" && r.data);
  const requests = (overview?.data as { requests?: { id: string; latestComparison: { id: string } | null }[] } | undefined)?.requests ?? [];
  const comparisonId = ctx.comparison?.id ?? (requests.length === 1 ? requests[0].latestComparison?.id : undefined);
  const requestId = ctx.procurementRequest?.id ?? (requests.length === 1 ? requests[0].id : undefined);
  const done = (name: string) => results.some((r) => r.name === name);
  if (has(question, /dopra|dodaci|platebn|splatnost|slev|podmink|delivery|payment|discount|terms/)) return done("retrieveCommercialEvidence") ? null : call("retrieveCommercialEvidence", { question });
  if (!comparisonId) return done("getProjectOverview") ? null : call("getProjectOverview", {});
  if (has(question, /histor|predchoz|drive|previous|earlier|zdrazil|more expensive/)) {
    const history = results.find((r) => r.name === "listComparisonHistory")?.data as { id: string }[] | undefined;
    if (!history) return requestId ? call("listComparisonHistory", { requestId }) : null;
    return history.length > 1 && !done("compareSnapshots") ? call("compareSnapshots", { baseComparisonId: history[1].id, comparisonId: history[0].id }) : null;
  }
  if (has(question, /(proc|why).*(vylouc|exclu)/)) return done("getEligibleOffers") ? null : call("getEligibleOffers", { comparisonId });
  if (has(question, /vylouc|vyrad|exclude|without|bez /)) {
    if (!ctx.resolvedReference || done("calculateScenarios")) return null;
    return call("calculateScenarios", { comparisonId, scenarios: [{ id: "without", label: `Bez ${ctx.resolvedReference.supplierName}`, maxSuppliers: null, onlySupplierIds: null, excludeSupplierIds: [ctx.resolvedReference.supplierId] }] });
  }
  const max = fold(question).match(/(?:max\w*|nejvyse|at most|maximum of)\s+(?:u\s+)?(\d|dva|dvou|two|jednoho|one)/);
  if (max) {
    const n = { dva: 2, dvou: 2, two: 2, jednoho: 1, one: 1 }[max[1]] ?? Number(max[1]);
    return done("calculateScenarios") ? null : call("calculateScenarios", { comparisonId, scenarios: [{ id: `max${n}`, label: `Max. ${n} dodavatelé`, maxSuppliers: n, onlySupplierIds: null, excludeSupplierIds: [] }] });
  }
  if (has(question, /chybi|chybej|missing/)) return done("explainMissingInformation") ? null : call("explainMissingInformation", { comparisonId });
  if (has(question, /kombinac|minimaliz|rozdel|combination|minimi|allocation/)) return done("getComparisonSummary") ? null : call("getComparisonSummary", { comparisonId });
  // Anything else that is not about price or cost is outside what this planner can route.
  if (!has(question, /cen|levn|stoj|celk|kolik|total|price|cost|cheap/)) return null;
  return done("compareSuppliers") ? null : call("compareSuppliers", { comparisonId });
}

function answer(question: string, ctx: Context, results: (Result & { name: string })[]) {
  const en = !/[ěščřžýáíéůúťďň]/i.test(question) && /\b(the|which|what|how|is|are|supplier)\b/i.test(question);
  const say = (cs: string, english: string) => (en ? english : cs);
  const base = { language: en ? "en" : "cs", claims: [] as unknown[], display: [] as unknown[], assumptions: [] as string[], missingInformation: [] as string[], conflicts: [] as string[], nextSteps: [] as string[] };
  const ok = results.filter((r) => !r.error);
  const last = ok.at(-1);
  if (has(question, /vylouc|vyrad|exclude|without|bez /) && !has(question, /(proc|why)/) && !ctx.resolvedReference && !ok.some((r) => r.name === "calculateScenarios"))
    return { ...base, status: "needs_clarification", summary: say("Kterého dodavatele mám vyloučit?", "Which supplier should I exclude?"), clarification: { question: say("Kterého dodavatele mám vyloučit?", "Which supplier should I exclude?"), options: [] } };
  if (!last) return { ...base, status: "insufficient_evidence", summary: say("K této otázce nemám v datech projektu podklady ani vhodný nástroj.", "The project data holds no evidence for this question, and no tool answers it.") };
  if (last.name === "getProjectOverview" || last.name === "listComparisonHistory")
    return { ...base, status: "insufficient_evidence", summary: say("K této otázce nemám v projektu uložené porovnání ani podklady. Spusťte porovnání u nákupního požadavku.", "There is no stored comparison or evidence for this question in the project. Run a comparison on a procurement request first."), nextSteps: [say("Otevřete nákupní požadavek a spusťte porovnání.", "Open a procurement request and run a comparison.")] };
  const fact = (match: (label: string) => boolean) => last.facts?.find((f) => match(f.label))?.id;
  const total = (prefix?: string) => fact((l) => (!prefix || l.startsWith(prefix)) && /: (celkem|total)$/.test(l));
  switch (last.name) {
    case "compareSuppliers": {
      const suppliers = (last.data as { supplierName: string; rank: number | null; total: { state: string } }[]).filter((s) => s.rank !== null).sort((a, b) => a.rank! - b.rank!);
      const best = suppliers[0];
      const id = best && total(best.supplierName);
      return { ...base, status: id ? "answered" : "insufficient_evidence", display: [{ kind: "supplier_comparison", operationId: last.operationId }],
        summary: id ? say(`Nejnižší ověřený celkový náklad má ${best.supplierName}: {{${id}}}.`, `${best.supplierName} has the lowest verified total cost: {{${id}}}.`) : say("Žádný dodavatel nemá ověřený celkový náklad.", "No supplier has a verified total cost."),
        claims: id ? [{ type: "calculation", text: say(`${best.supplierName} celkem {{${id}}} podle uloženého porovnání.`, `${best.supplierName} total {{${id}}} according to the stored comparison.`) }] : [] };
    }
    case "calculateScenarios":
    case "getComparisonSummary": {
      const scenarios = (last.name === "calculateScenarios" ? last.data : (last.data as { scenarios: unknown[] }).scenarios) as { id: string; label: string; status: string; totals: unknown }[];
      const s = scenarios.find((x) => x.totals) ?? scenarios[0];
      const id = s && fact((l) => l === `${s.label}: celkem` || l === `${s.label}: total`);
      return { ...base, status: id ? "answered" : "insufficient_evidence", display: s ? [{ kind: "allocation", operationId: last.operationId, scenarioId: s.id }] : [],
        summary: id ? say(`Scénář „${s.label}“ stojí celkem {{${id}}}.`, `Scenario "${s.label}" costs {{${id}}} in total.`) : say(`Scénář „${s?.label ?? ""}“ nemá ověřený výsledek.`, `Scenario "${s?.label ?? ""}" has no verified result.`),
        claims: id ? [{ type: "calculation", text: say(`Celkem {{${id}}} (deterministický řešič).`, `Total {{${id}}} (deterministic solver).`) }] : [],
        ...(ctx.resolvedReference ? { assumptions: [say(`Vyloučen dodavatel ${ctx.resolvedReference.supplierName}.`, `Excluded supplier ${ctx.resolvedReference.supplierName}.`)] } : {}) };
    }
    case "getEligibleOffers": {
      const lines = last.data as { requestLineId: string; description: string; excluded: { supplierId: string; description: string; reasons: { message: string }[] }[] }[];
      const line = lines.find((l) => l.excluded.length) ?? lines[0];
      return { ...base, status: "answered", display: line ? [{ kind: "line_offers", operationId: last.operationId, requestLineId: line.requestLineId }] : [],
        summary: say("Důvody vyloučení nabídek jsou v tabulce u každé položky.", "Exclusion reasons are listed per offer in the table."),
        claims: lines.flatMap((l) => l.excluded).slice(0, 4).map((x) => ({ type: "interpretation", text: `${x.description}: ${x.reasons.map((r) => r.message).join(" ")}` })) };
    }
    case "explainMissingInformation": {
      const data = last.data as { missing: { message: string }[] };
      return { ...base, status: "answered", summary: say(`Počet chybějících údajů: {{${last.facts![0].id}}}.`, `Missing facts: {{${last.facts![0].id}}}.`), missingInformation: data.missing.slice(0, 5).map((m) => m.message) };
    }
    case "compareSnapshots": {
      const id = fact((l) => /: (rozdíl|difference)$/.test(l));
      return { ...base, status: id ? "answered" : "insufficient_evidence", display: [{ kind: "snapshot_delta", operationId: last.operationId }],
        summary: id ? say(`Změna oproti dřívějšímu porovnání: {{${id}}}.`, `Change since the earlier comparison: {{${id}}}.`) : say("Porovnání nelze srovnat.", "The comparisons cannot be compared.") };
    }
    case "retrieveCommercialEvidence": {
      const data = last.data as { entries: { text: string }[]; insufficientEvidence: boolean; missingEvidence: string[] };
      const claims = data.entries.flatMap((e) => e.text.split("\n")).slice(0, 4).flatMap((line) => {
        const item = JSON.parse(line) as { source?: unknown; status?: string; untrustedQuote?: string; untrustedPassage?: string };
        if (!item.source) return [];
        const quote = item.untrustedQuote?.slice(0, 200);
        const text = (item.untrustedQuote ?? item.untrustedPassage ?? "").replace(/\s+/g, " ").slice(0, 200);
        const prefix = item.status ? say(item.status === "approved" || item.status === "corrected" ? "Schválená podmínka: " : "Neověřený návrh podmínky: ", item.status === "approved" || item.status === "corrected" ? "Approved term: " : "Unreviewed proposed term: ") : say("Zdrojová pasáž: ", "Source passage: ");
        return [{ type: "document", text: `${prefix}„${text}“`, citations: [{ source: item.source, ...(quote ? { quote } : {}) }] }];
      });
      return { ...base, status: claims.length ? (data.insufficientEvidence ? "partial" : "answered") : "insufficient_evidence",
        summary: claims.length ? say("Nalezené podmínky jsou uvedeny níže se zdroji.", "The terms found are listed below with their sources.") : say("V dokumentech jsem k tomu nenašel podklady.", "I found no evidence for this in the documents."),
        claims, missingInformation: data.missingEvidence.map((t: string) => say(`Chybí podklad: ${TYPE_LABEL[t as TermType] ?? t}`, `Missing evidence: ${t.replaceAll("_", " ")}`)) };
    }
    default:
      return { ...base, status: "insufficient_evidence", summary: say("Na tuto otázku testovací plánovač neumí odpovědět.", "The test planner cannot answer this question.") };
  }
}

export function scriptedProvider(): ModelProvider {
  return {
    name: "mock",
    model: "scripted-planner@1",
    capabilities: { structuredOutput: false, embeddings: false, reasoningEffort: false, toolCalling: true, forcedToolChoice: true, tokenStreaming: false },
    dataBoundary: "local",
    call: () => Promise.reject(new Error("scripted planner has no generate()")),
    async chat(request: ChatRequest): Promise<ChatTurn> {
      const { context, question, results } = parseTurn(request.messages);
      const forced = typeof request.toolChoice === "object";
      const next = forced ? null : nextCall(question, context, results);
      return { text: "", toolCalls: [next ?? call("submit_answer", answer(question, context, results))], usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }, servedModel: "scripted-planner@1" };
    },
  };
}
