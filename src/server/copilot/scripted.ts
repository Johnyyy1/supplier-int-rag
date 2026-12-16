import type { ChatMessage, ChatRequest, ChatTurn, ModelProvider, ToolCall } from "../ai/core.ts";
import { TYPE_LABEL, type TermType } from "../../lib/commercial/terms.ts";

/**
 * A deterministic planner that speaks the chat-provider protocol. It exercises
 * the real tools, scope checks, verification, persistence and UI without any
 * language model (browser tests, offline demos, CI). It is not a Copilot model:
 * money questions are routed only by the application's resolved financialIntent
 * (intent.ts), other questions by a few keywords, and anything else is declined
 * rather than answered with a value meant for another question. The UI says so.
 */

interface ModelFact { id: string; label: string; value: string; kind?: string; scenario?: string; suppliers?: string[]; requestLineId?: string; snapshot?: string; calculation?: string; optimality?: string; component?: string; coverage?: string }
interface Result { operationId?: string; error?: string; facts?: ModelFact[]; data?: unknown }
interface Intent {
  target: string | null; unanswerable: string | null; vat: string | null; suppliers: { id: string; name: string }[]; requestLineIds: string[];
  constraints: { maxSuppliers: number | null; excludeSupplierIds: string[]; quantityOverrides: { requestLineId: string; quantity: string }[]; excludeSuppliers: { id: string; name: string }[] };
}
interface Context { project?: { id: string } | null; procurementRequest?: { id: string } | null; comparison?: { id: string } | null; resolvedReference?: { supplierId: string; supplierName: string }; financialIntent?: Intent }
type Done = Result & { name: string };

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

const constrained = (i: Intent) => i.constraints.maxSuppliers !== null || i.constraints.excludeSupplierIds.length > 0 || i.constraints.quantityOverrides.length > 0;

function nextCall(question: string, ctx: Context, results: Done[]): ToolCall | null {
  const overview = results.find((r) => r.name === "getProjectOverview" && r.data);
  const requests = (overview?.data as { requests?: { id: string; latestComparison: { id: string } | null }[] } | undefined)?.requests ?? [];
  const comparisonId = ctx.comparison?.id ?? (requests.length === 1 ? requests[0].latestComparison?.id : undefined);
  const requestId = ctx.procurementRequest?.id ?? (requests.length === 1 ? requests[0].id : undefined);
  const done = (name: string) => results.some((r) => r.name === name);
  const once = (name: string, args: unknown) => (done(name) ? null : call(name, args));
  const intent = ctx.financialIntent;

  if (intent) {
    if (intent.unanswerable || intent.target === "payment_discount") return null;
    if (!comparisonId) return once("getProjectOverview", {});
    switch (intent.target) {
      case "historical_change":
      case "historical_value": {
        const history = results.find((r) => r.name === "listComparisonHistory")?.data as { id: string }[] | undefined;
        if (!history) return requestId ? call("listComparisonHistory", { requestId }) : null;
        return history.length > 1 ? once("compareSnapshots", { baseComparisonId: history[1].id, comparisonId: history[0].id }) : null;
      }
      case "optimized_total": {
        if (!constrained(intent)) return once("getComparisonSummary", { comparisonId });
        const { maxSuppliers, excludeSupplierIds, quantityOverrides, excludeSuppliers } = intent.constraints;
        const label = [maxSuppliers !== null ? `Max. ${maxSuppliers}` : "", excludeSuppliers.length ? `Bez ${excludeSuppliers.map((s) => s.name).join(", ")}` : "", quantityOverrides.length ? "Jiné množství" : ""].filter(Boolean).join(" · ");
        return once("calculateScenarios", { comparisonId, scenarios: [{ id: "question", label, maxSuppliers, onlySupplierIds: null, excludeSupplierIds }], ...(quantityOverrides.length ? { quantityOverrides } : {}) });
      }
      case "supplier_total":
      case "delivery":
        return once("compareSuppliers", { comparisonId });
      case "line_price":
        return once("getEligibleOffers", { comparisonId, ...(intent.requestLineIds.length === 1 ? { requestLineId: intent.requestLineIds[0] } : {}) });
      case "savings":
        return once("getComparisonSummary", { comparisonId });
    }
  }
  if (has(question, /dopra|dodaci|platebn|splatnost|slev|podmink|delivery|payment|discount|terms/)) return once("retrieveCommercialEvidence", { question });
  if (!comparisonId) return once("getProjectOverview", {});
  if (has(question, /(proc|why).*(vylouc|exclu)/)) return once("getEligibleOffers", { comparisonId });
  if (has(question, /chybi|chybej|missing/)) return once("explainMissingInformation", { comparisonId });
  // A money question the application could not resolve is declined, not answered with whatever total exists.
  return null;
}

function answer(question: string, ctx: Context, results: Done[]) {
  const en = !/[ěščřžýáíéůúťďň]/i.test(question) && /\b(the|which|what|how|is|are|supplier|can)\b/i.test(question);
  const say = (cs: string, english: string) => (en ? english : cs);
  const base = { language: en ? "en" : "cs", claims: [] as unknown[], display: [] as unknown[], assumptions: [] as string[], missingInformation: [] as string[], conflicts: [] as string[], nextSteps: [] as string[] };
  const intent = ctx.financialIntent;
  const ok = results.filter((r) => !r.error);
  const last = ok.at(-1);
  const insufficient = (cs: string, english: string) => ({ ...base, status: "insufficient_evidence", summary: say(cs, english) });
  if (intent?.unanswerable) return insufficient(intent.unanswerable, intent.unanswerable);
  if (intent?.target === "payment_discount") return insufficient("Skonto ani jiné slevy za včasnou platbu nástroje nepočítají a v datech projektu k nim nemám podklad.", "The tools do not calculate early-payment discounts, and the project data has no evidence for one.");
  if (!last) return insufficient("K této otázce nemám v datech projektu podklady ani vhodný nástroj.", "The project data holds no evidence for this question, and no tool answers it.");
  if (last.name === "getProjectOverview" || last.name === "listComparisonHistory")
    return { ...insufficient("K této otázce nemám v projektu uložené porovnání ani podklady. Spusťte porovnání u nákupního požadavku.", "There is no stored comparison or evidence for this question in the project. Run a comparison on a procurement request first."), nextSteps: [say("Otevřete nákupní požadavek a spusťte porovnání.", "Open a procurement request and run a comparison.")] };
  // A result cut by the tool-result budget is not read as data.
  if (typeof last.data === "string") return insufficient("Výsledek nástroje byl příliš velký a byl zkrácen; upřesněte prosím otázku.", "The tool result was too large and was truncated; please narrow the question.");
  const facts = last.facts ?? [];
  const pick = (match: (f: ModelFact) => boolean) => facts.find(match);
  const of = (f: ModelFact, supplierId: string) => f.suppliers?.length === 1 && f.suppliers[0] === supplierId;
  const named = intent?.suppliers ?? [];
  const lineId = intent?.requestLineIds.length === 1 ? intent.requestLineIds[0] : undefined;
  const calc = (text: string) => ({ type: "calculation", text });

  switch (last.name) {
    case "compareSuppliers": {
      const suppliers = (last.data as { supplierId: string; supplierName: string; rank: number | null }[]).filter((s) => s.rank !== null).sort((a, b) => a.rank! - b.rank!);
      if (intent?.target === "delivery") {
        const rows = (named.length ? named : suppliers.map((s) => ({ id: s.supplierId, name: s.supplierName }))).flatMap((s) => {
          const f = pick((x) => x.component === "delivery" && of(x, s.id));
          return f ? [{ name: s.name, id: f.id }] : [];
        });
        if (!rows.length) return insufficient("Cena dopravy není v porovnání známá.", "The delivery cost is not known in the comparison.");
        return { ...base, status: "answered", display: [{ kind: "supplier_comparison", operationId: last.operationId }],
          summary: rows.map((r) => say(`Doprava u ${r.name}: {{${r.id}}}.`, `Delivery at ${r.name}: {{${r.id}}}.`)).join(" "),
          claims: rows.map((r) => calc(say(`${r.name} doprava {{${r.id}}} podle uloženého porovnání.`, `${r.name} delivery {{${r.id}}} according to the stored comparison.`))) };
      }
      if (named.length === 1) {
        const s = named[0];
        const complete = pick((x) => x.kind === "supplier_total" && of(x, s.id));
        if (complete) return { ...base, status: "answered", display: [{ kind: "supplier_comparison", operationId: last.operationId }],
          summary: say(`Celý nákup u ${s.name} stojí {{${complete.id}}}.`, `Buying everything from ${s.name} costs {{${complete.id}}}.`),
          claims: [calc(say(`${s.name} celkem {{${complete.id}}} podle uloženého porovnání.`, `${s.name} total {{${complete.id}}} according to the stored comparison.`))] };
        const part = pick((x) => (x.kind === "partial_supplier_subtotal" || x.kind === "lower_bound") && of(x, s.id));
        return { ...base, status: part ? "partial" : "insufficient_evidence", display: [{ kind: "supplier_comparison", operationId: last.operationId }],
          summary: say(`${s.name} nemá úplnou ověřenou nabídku na celý požadavek, proto celkovou cenu celého nákupu u něj nelze určit.`, `${s.name} has no complete verified offer for the whole request, so the cost of buying everything from it cannot be determined.`),
          claims: part ? [calc(say(`Známá část u ${s.name}: {{${part.id}}}.`, `Known part at ${s.name}: {{${part.id}}}.`))] : [],
          missingInformation: [say(`Pokrytí ${s.name}: ${part?.coverage ?? "?"} položek.`, `${s.name} coverage: ${part?.coverage ?? "?"} lines.`)] };
      }
      const best = suppliers[0];
      const id = best && pick((x) => x.kind === "supplier_total" && of(x, best.supplierId))?.id;
      return { ...base, status: id ? "answered" : "insufficient_evidence", display: [{ kind: "supplier_comparison", operationId: last.operationId }],
        summary: id ? say(`Nejnižší ověřený celkový náklad u jednoho dodavatele má ${best.supplierName}: {{${id}}}.`, `${best.supplierName} has the lowest verified total from a single supplier: {{${id}}}.`) : say("Žádný dodavatel nemá úplnou ověřenou nabídku.", "No supplier has a complete verified offer."),
        claims: id ? [calc(say(`${best.supplierName} celkem {{${id}}} podle uloženého porovnání.`, `${best.supplierName} total {{${id}}} according to the stored comparison.`))] : [] };
    }
    case "calculateScenarios":
    case "getComparisonSummary": {
      const scenarios = (last.name === "calculateScenarios" ? last.data : (last.data as { scenarios: unknown[] }).scenarios) as { id: string; label: string; totals: unknown }[];
      if (intent?.target === "savings") {
        const saving = pick((x) => x.kind === "absolute_savings");
        return saving ? { ...base, status: "answered", summary: say(`Rozdělení nákupu ušetří {{${saving.id}}} (${saving.label}).`, `Splitting the purchase saves {{${saving.id}}} (${saving.label}).`), claims: [calc(say(`Úspora {{${saving.id}}} podle uloženého porovnání.`, `Savings {{${saving.id}}} according to the stored comparison.`))] }
          : insufficient("Uložené porovnání úsporu proti tomuto základu neuvádí.", "The stored comparison states no savings against this baseline.");
      }
      const s = last.name === "calculateScenarios" ? scenarios[0] : scenarios.find((x) => x.id === "lowest") ?? scenarios[0];
      const total = s && pick((x) => x.scenario === s.id && (x.kind === "optimized_total" || x.kind === "conditional_total"));
      return { ...base, status: total ? "answered" : "insufficient_evidence", display: s ? [{ kind: "allocation", operationId: last.operationId, scenarioId: s.id }] : [],
        summary: total ? say(`Scénář „${s.label}“ stojí celkem {{${total.id}}}.`, `Scenario "${s.label}" costs {{${total.id}}} in total.`) : say(`Scénář „${s?.label ?? ""}“ nemá ověřený výsledek: požadavek s těmito omezeními nelze úplně pokrýt ověřenými nabídkami.`, `Scenario "${s?.label ?? ""}" has no verified result: the request cannot be fully covered by verified offers under these constraints.`),
        claims: total ? [calc(say(`Celkem {{${total.id}}} (deterministický řešič).`, `Total {{${total.id}}} (deterministic solver).`))] : [],
        ...(ctx.resolvedReference ? { assumptions: [say(`Vyloučen dodavatel ${ctx.resolvedReference.supplierName}.`, `Excluded supplier ${ctx.resolvedReference.supplierName}.`)] } : {}) };
    }
    case "getEligibleOffers": {
      const lines = last.data as { requestLineId: string; description: string; excluded: { supplierId: string; description: string; reasons: { message: string }[] }[] }[];
      if (intent?.target === "line_price") {
        const line = lines.find((l) => l.requestLineId === lineId) ?? (lines.length === 1 ? lines[0] : undefined);
        if (!line) return insufficient("Upřesněte prosím položku požadavku.", "Please name the request line.");
        const supplier = named[0];
        const f = supplier
          ? pick((x) => x.kind === "line_total" && x.requestLineId === line.requestLineId && of(x, supplier.id))
          : pick((x) => x.kind === "line_total" && x.requestLineId === line.requestLineId && x.optimality === "optimal");
        const unit = f && pick((x) => x.kind === "unit_price" && x.requestLineId === line.requestLineId && !!f.suppliers && of(x, f.suppliers[0]));
        if (!f) return insufficient(supplier ? `${supplier.name} nemá na položku „${line.description}“ způsobilou nabídku.` : `Položka „${line.description}“ nemá ověřenou cenu.`, supplier ? `${supplier.name} has no eligible offer for "${line.description}".` : `"${line.description}" has no verified price.`);
        return { ...base, status: "answered", display: [{ kind: "line_offers", operationId: last.operationId, requestLineId: line.requestLineId }],
          summary: say(`${line.description}: {{${f.id}}}${unit ? ` ({{${unit.id}}})` : ""}.`, `${line.description}: {{${f.id}}}${unit ? ` ({{${unit.id}}})` : ""}.`),
          claims: [calc(say(`Součet za položku {{${f.id}}} podle uloženého porovnání.`, `Line total {{${f.id}}} according to the stored comparison.`))] };
      }
      const line = lines.find((l) => l.excluded.length) ?? lines[0];
      return { ...base, status: "answered", display: line ? [{ kind: "line_offers", operationId: last.operationId, requestLineId: line.requestLineId }] : [],
        summary: say("Důvody vyloučení nabídek jsou v tabulce u každé položky.", "Exclusion reasons are listed per offer in the table."),
        claims: lines.flatMap((l) => l.excluded).slice(0, 4).map((x) => ({ type: "interpretation", text: `${x.description}: ${x.reasons.map((r) => r.message).join(" ")}` })) };
    }
    case "explainMissingInformation": {
      const data = last.data as { missing: { message: string }[] };
      return { ...base, status: "answered", summary: say(`Počet chybějících údajů: {{${facts[0].id}}}.`, `Missing facts: {{${facts[0].id}}}.`), missingInformation: data.missing.slice(0, 5).map((m) => m.message) };
    }
    case "compareSnapshots": {
      const scenario = (x: ModelFact) => x.scenario === "lowest";
      const line = (x: ModelFact) => !!lineId && x.requestLineId === lineId;
      const where = (x: ModelFact) => (lineId ? line(x) : scenario(x));
      const f = intent?.target === "historical_value"
        ? pick((x) => where(x) && x.snapshot === "historical")
        : pick((x) => where(x) && x.kind === "difference");
      return { ...base, status: f ? "answered" : "insufficient_evidence", display: [{ kind: "snapshot_delta", operationId: last.operationId }],
        summary: !f ? say("Porovnání nelze srovnat.", "The comparisons cannot be compared.")
          : intent?.target === "historical_value" ? say(`V dřívějším porovnání: {{${f.id}}}.`, `In the earlier comparison: {{${f.id}}}.`)
          : say(`Změna oproti dřívějšímu porovnání: {{${f.id}}}.`, `Change since the earlier comparison: {{${f.id}}}.`) };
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
      return insufficient("Na tuto otázku testovací plánovač neumí odpovědět.", "The test planner cannot answer this question.");
  }
}

export function scriptedProvider(): ModelProvider {
  return {
    name: "mock",
    model: "scripted-planner@2",
    capabilities: { structuredOutput: false, embeddings: false, reasoningEffort: false, toolCalling: true, forcedToolChoice: true, tokenStreaming: false },
    dataBoundary: "local",
    call: () => Promise.reject(new Error("scripted planner has no generate()")),
    async chat(request: ChatRequest): Promise<ChatTurn> {
      const { context, question, results } = parseTurn(request.messages);
      const forced = typeof request.toolChoice === "object";
      const next = forced ? null : nextCall(question, context, results);
      return { text: "", toolCalls: [next ?? call("submit_answer", answer(question, context, results))], usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }, servedModel: "scripted-planner@2" };
    },
  };
}
