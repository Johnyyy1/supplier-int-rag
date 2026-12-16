// Answer-level verification without a database: money is rendered from facts,
// unsupported numbers and fabricated references are rejected, document claims
// need valid citations, and nothing is called "supported" semantically.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Fact } from "../../lib/copilot/types.ts";
import { checkText, ModelAnswer, verifyAnswer, type Resolution } from "./verify.ts";
import { answerIssues, resolveOrdinal } from "./agent.ts";

const fact = (id: string, value: string, extra: Partial<Fact> = {}): Fact => ({
  id, kind: "money", label: id, value, display: `${value} CZK`, currency: "CZK", authority: "authoritative", tool: "calculateScenarios", operationId: "op", scope: {}, ...extra,
});
const facts = new Map([["F1", fact("F1", "7750.00")], ["F2", fact("F2", "20", { kind: "quantity", unit: "ks", currency: undefined })], ["F3", fact("F3", "290.00", { currency: "EUR" })]]);
const g = { facts, question: new Set(["500"]), data: new Set(["4006381333931"]), dates: new Set(["2099-12-31"]) };

test("money in text must be a fact; an equal amount is replaced by the fact itself", () => {
  const linked = checkText("Nejlevnější je OEZ za 7 750,00 Kč.", g, null);
  assert.equal(linked.problem, null);
  assert.deepEqual(linked.segments.filter((s) => "fact" in s), [{ fact: "F1" }], "the UI renders F1, not the model's digits");
  assert.equal(checkText("Celkem 7 500 Kč.", g, null).problem, "unverified_amount");
  assert.equal(checkText("Celkem 7750 EUR.", g, null).problem, "currency_mismatch", "right digits, wrong currency");
  assert.equal(checkText("Celkem {{F3}} Kč.", g, null).problem, "currency_mismatch", "a fact restated in another currency");
  assert.equal(checkText("Nakoupí se {{F2}} m.", g, null).problem, "unit_mismatch");
  assert.equal(checkText("Celkem {{F9}}.", g, null).problem, "unknown_fact", "fabricated fact id");
  const placeholder = checkText("Celkem {{F1}} CZK.", g, null);
  assert.deepEqual(placeholder.segments, [{ text: "Celkem " }, { fact: "F1" }, { text: "." }], "redundant currency after a fact is dropped");
});

test("other numbers need a source; identifiers and small counts are not claims", () => {
  assert.equal(checkText("Při 500 kusech se pořadí nemění.", g, null).problem, null, "taken from the question");
  assert.equal(checkText("EAN 4006381333931 odpovídá.", g, null).problem, null, "present in tool data");
  assert.equal(checkText("Jistič LTN-16B-1 a kabel 3x2,5 od 2 dodavatelů.", g, null).problem, null);
  assert.equal(checkText("Platí do 31. 12. 2099.", g, null).problem, null, "date found in tool data");
  assert.equal(checkText("Platí do 31. 12. 2031.", g, null).problem, "unsupported_number");
  assert.equal(checkText("Sleva je 37 %.", g, null).problem, "unsupported_number");
  assert.equal(checkText("Sleva je 37 %.", g, new Set(["37"])).problem, null, "number found in the cited evidence");
});

const base = { language: "cs", claims: [], display: [], assumptions: [], missingInformation: [], conflicts: [], nextSteps: [] } as const;
const resolve = async (c: { source: unknown; quote?: string }): Promise<Resolution> =>
  (c.source as { id: string }).id === "good" ? { valid: true, source: { kind: "passage", versionId: "v", id: "good" }, text: "Doprava 300 Kč, zdarma od 5 000 Kč.", status: "approved", label: "ELMAT · A7", ...(c.quote ? { quote: c.quote } : {}) } : { valid: false };

test("claims: calculations need facts, document claims need valid citations, bad parts are removed and reported", async () => {
  const answer = ModelAnswer.parse({
    ...base, status: "answered",
    summary: "Nejnižší ověřený náklad je {{F1}}. Úspora je 12 000 Kč.",
    claims: [
      { type: "calculation", text: "Scénář stojí {{F1}}." },
      { type: "calculation", text: "Doprava se vyplatí." },
      { type: "document", text: "ELMAT účtuje dopravu 300 Kč.", citations: [{ source: { id: "good" }, quote: "Doprava 300 Kč" }] },
      { type: "document", text: "Platba předem.", citations: [{ source: { id: "forged" } }] },
      { type: "document", text: "Dodání do 3 dnů." },
      { type: "recommendation", text: "Doporučuji ověřit dostupnost." },
    ],
    assumptions: ["Kurz 31,5 CZK/EUR."],
  });
  const v = await verifyAnswer({ answer, question: "Kdo je nejlevnější?", facts, toolData: [], resolve });
  assert.equal(v.status, "partial");
  assert.deepEqual(v.summary, [{ text: "Nejnižší ověřený náklad je " }, { fact: "F1" }, { text: "." }]);
  assert.deepEqual(v.claims.map((c) => [c.type, c.verification]), [["calculation", "verified_calculation"], ["document", "quote_verified"], ["recommendation", "recommendation"]]);
  assert.equal(v.claims[1].numbersInEvidence, true);
  assert.equal(v.claims[1].citations[0].status, "approved");
  assert.deepEqual(v.rejected.map((r) => r.reason).sort(), ["invalid_citation", "invalid_citation", "no_tool_result", "no_valid_citation", "unverified_amount", "unverified_amount"].sort());
  assert.equal(v.checks.citations.invalid, 1);
  assert.deepEqual(v.assumptions, []);
});

test("everything unverifiable means insufficient evidence, and a clarification keeps its question", async () => {
  const empty = await verifyAnswer({ answer: ModelAnswer.parse({ ...base, status: "answered", summary: "Celkem 99 999 Kč." }), question: "?", facts, toolData: [], resolve });
  assert.equal(empty.status, "insufficient_evidence");
  const ask = await verifyAnswer({ answer: ModelAnswer.parse({ ...base, status: "needs_clarification", summary: "Kterého?", clarification: { question: "Kterého dodavatele?", options: ["ELMAT", "OEZ Direct"] } }), question: "?", facts, toolData: [], resolve });
  assert.deepEqual(ask.clarification, { question: "Kterého dodavatele?", options: ["ELMAT", "OEZ Direct"] });
});

test("ordinal follow-ups resolve against exactly one shown order, otherwise they are ambiguous", () => {
  const table = (title: string, names: string[]) => ({ kind: "supplier_comparison" as const, title, comparisonId: "c", suppliers: names.map((n) => ({ id: n, name: n })) });
  const one = { comparisonIds: ["c"], scenarios: [], orderings: [table("Srovnání", ["ELMAT", "OEZ", "Kabely"])] };
  assert.deepEqual(resolveOrdinal("Vylouč druhého dodavatele", one), { kind: "resolved", phrase: "druhého dodavatele", supplier: { id: "OEZ", name: "OEZ" }, ordering: one.orderings[0] });
  assert.equal((resolveOrdinal("Exclude the last supplier", one) as { supplier: { id: string } }).supplier.id, "Kabely");
  const two = { ...one, orderings: [...one.orderings, table("Rozdělení", ["ELMAT", "Kabely"])] };
  assert.equal(resolveOrdinal("Vylouč druhého dodavatele", two).kind, "ambiguous", "two tables disagree on position 2");
  assert.equal(resolveOrdinal("Exclude the second supplier", null).kind, "ambiguous", "nothing was shown");
  assert.equal(resolveOrdinal("Which supplier is cheapest?", one).kind, "none");
});

test("an array sent as a JSON string is parsed, then validated like any other answer", () => {
  const base = { status: "answered", language: "cs", summary: "Ok." };
  const parsed = ModelAnswer.parse({ ...base, claims: '[{"text":"ELMAT celkem {{F1}}.","type":"calculation"}]', nextSteps: '["Spustit porovnání."]' });
  assert.equal(parsed.claims[0].text, "ELMAT celkem {{F1}}.");
  assert.deepEqual(parsed.nextSteps, ["Spustit porovnání."]);
  assert.deepEqual(ModelAnswer.parse(base).claims, [], "omitted lists still default to empty");
  assert.equal(ModelAnswer.safeParse({ ...base, claims: '[{"text": "broken"}], {' }).success, false, "malformed JSON is rejected, not guessed");
  assert.equal(ModelAnswer.safeParse({ ...base, claims: '[{"text":"x","type":"invented"}]' }).success, false, "parsed content is still validated");
});

test("invalid answers are reported to the model as one clear issue per field", () => {
  const parsed = ModelAnswer.safeParse({ status: "answered", language: "cs", summary: "Ok.", claims: '[{"text": "broken"}], {' });
  assert.equal(parsed.success, false);
  assert.deepEqual(answerIssues(parsed.error!.issues), ["claims: Invalid input: expected array, received string. Send a JSON array of objects, not a string"]);
});

test("a grounded value that does not answer the question is removed, in every spelling, and the removal shows no amount", async () => {
  const relevant = (f: Fact) => f.id !== "F1";
  const r = { ...g, relevant };
  assert.equal(checkText("Celkem {{F1}}.", r, null).problem, "irrelevant_value");
  assert.equal(checkText("Celkem 7 750,00 Kč.", r, null).problem, "irrelevant_value", "typed out instead of referenced");
  assert.equal(checkText("ELMAT: 7750.", r, null).problem, "irrelevant_value", "a bare number equal to the value");
  assert.equal(checkText("Celkem {{F3}} EUR.", r, null).problem, null);
  const answer = ModelAnswer.parse({ ...base, status: "answered", summary: "Nejlevnější je ELMAT za {{F1}}.", claims: [{ type: "calculation", text: "ELMAT celkem 7 750,00 Kč." }] });
  const v = await verifyAnswer({ answer, question: "q", facts, toolData: [], resolve, relevant, notice: "Žádná hodnota neodpovídá otázce." });
  assert.equal(v.status, "insufficient_evidence");
  assert.deepEqual(v.summary, [{ text: "Žádná hodnota neodpovídá otázce." }]);
  assert.deepEqual(v.rejected.map((x) => x.reason), ["irrelevant_value", "irrelevant_value"]);
  assert.ok(v.rejected.every((x) => !/\d|\{\{/.test(x.text)), `removed text carries no amount: ${JSON.stringify(v.rejected)}`);
  assert.deepEqual(v.referencedFacts, []);
  assert.deepEqual(v.irrelevantFacts, ["F1"]);
});
