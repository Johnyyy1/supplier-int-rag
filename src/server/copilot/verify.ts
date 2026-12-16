import { z } from "zod";
import { compare, parseNumber, trim } from "../pipeline/numbers.ts";
import type { AnswerCitation, AnswerClaim, Fact, Language, Rejected, RejectReason, Segment, VerifiedAnswer } from "../../lib/copilot/types.ts";

/**
 * The model's final answer (the `submit_answer` tool input) and its
 * deterministic verification. Numbers in model text must be facts from this
 * turn's tool results (rendered by the server), or demonstrably present in the
 * question, the tool data or the cited evidence. Document claims need a valid,
 * authorized citation. Nothing here asks a model whether a claim is true.
 */

const Text = z.string().trim().max(600);
// Small models often send an array as a JSON string; parse it, then validate as usual.
const stringified = <T extends z.ZodType>(schema: T) => z.preprocess((v) => {
  if (typeof v !== "string" || !/^\s*\[/.test(v)) return v;
  try { return JSON.parse(v); } catch { return v; }
}, schema);
const List = stringified(z.array(Text).max(6).default([]));

export const ModelAnswer = z.object({
  status: z.enum(["answered", "partial", "needs_clarification", "insufficient_evidence", "out_of_scope"]),
  language: z.enum(["cs", "en"]),
  summary: z.string().trim().min(1).max(1500),
  claims: stringified(z.array(z.object({
    text: Text.min(1),
    type: z.enum(["calculation", "numeric", "document", "interpretation", "recommendation"]),
    citations: z.array(z.object({ source: z.unknown(), quote: z.string().max(400).optional() })).max(5).default([]),
  })).max(12).default([])),
  display: stringified(z.array(z.object({
    kind: z.enum(["supplier_comparison", "allocation", "line_offers", "snapshot_delta"]),
    operationId: z.string().max(64),
    scenarioId: z.string().max(40).optional(),
    requestLineId: z.string().max(64).optional(),
  })).max(3).default([])),
  assumptions: List,
  missingInformation: List,
  conflicts: List,
  nextSteps: List,
  clarification: z.object({ question: Text.min(1), options: z.array(z.string().trim().max(160)).max(5).default([]) }).nullish(),
});
export type ModelAnswer = z.infer<typeof ModelAnswer>;

export type Resolution =
  | { valid: true; source: AnswerCitation["source"]; text: string; status: string; label: string; quote?: string }
  | { valid: false };

export interface VerifyInput {
  answer: ModelAnswer;
  question: string;
  facts: Map<string, Fact>;
  /** Every tool result of the turn, as returned (numbers in it count as grounded, never as verified facts). */
  toolData: unknown[];
  resolve: (citation: { source: unknown; quote?: string }) => Promise<Resolution>;
  /** Does a grounded fact answer the question as asked (intent.ts)? Default: every fact does. */
  relevant?: (fact: Fact) => boolean;
  /** Summary when nothing material remains because no value answers the question. */
  notice?: string;
}

const CURRENCY: Record<string, string> = { "kč": "CZK", kc: "CZK", czk: "CZK", eur: "EUR", "€": "EUR", usd: "USD", "$": "USD" };
const UNITS: Record<string, string> = { ks: "ks", pcs: "ks", pc: "ks", piece: "ks", pieces: "ks", m: "m", bal: "bal", kg: "kg" };
const PLACEHOLDER = /\{\{\s*(F\d{1,4})\s*\}\}/g;
const DATE = /(?<![\p{N}])(\d{4})-(\d{2})-(\d{2})(?![\p{N}])|(?<![\p{N}.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?![\p{N}])/gu;
// Digits not glued to letters, hyphens or slashes: product designations (B16, 3x2,5, LTN-16B-1) are identifiers, not claims.
const NUMBER = /(?<![\p{L}\p{N}_\-/])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)(?![\p{L}\p{N}_\-/])/gu;
const AFTER_CURRENCY = /^\s*(Kč|Kc|CZK|EUR|€|USD|\$)/i;
const BEFORE_CURRENCY = /(€|\$|EUR|CZK|USD)\s*$/i;
const AFTER_UNIT = /^\s*(ks|pcs|pc|pieces?|m|bal|kg)(?![\p{L}])/iu;

const norm = (value: string) => {
  const parsed = parseNumber(value);
  return parsed.ok ? trim(parsed.value) : null;
};

/** Numeric leaves of tool data, normalized: grounded numbers (not facts). */
function collectNumbers(value: unknown, out: Set<string>, dates: Set<string>, depth = 0) {
  if (depth > 12) return;
  if (typeof value === "number" && Number.isFinite(value)) out.add(trim(String(value)));
  else if (typeof value === "string") {
    if (/^-?\d+(\.\d+)?$/.test(value)) out.add(trim(value));
    for (const m of value.matchAll(/\d{4}-\d{2}-\d{2}/g)) dates.add(m[0]);
  } else if (Array.isArray(value)) for (const v of value) collectNumbers(v, out, dates, depth + 1);
  else if (value && typeof value === "object") for (const v of Object.values(value)) collectNumbers(v, out, dates, depth + 1);
}

function numbersIn(text: string) {
  const out = new Set<string>();
  for (const m of text.matchAll(NUMBER)) {
    const n = norm(m[1]);
    if (n) out.add(n);
  }
  return out;
}

interface Grounding {
  facts: Map<string, Fact>;
  question: Set<string>;
  data: Set<string>;
  dates: Set<string>;
  relevant?: (fact: Fact) => boolean;
}

interface Checked { segments: Segment[]; problem: RejectReason | null; numbers: number; grounded: number; factIds: string[]; evidenceHits: number; irrelevant: string[] }

/**
 * Splits text into literal and fact segments and checks every number. A money
 * amount that equals a fact (value and currency) is replaced by that fact, so
 * the UI renders the tool's value rather than the model's transcription.
 */
export function checkText(text: string, g: Grounding, evidence: Set<string> | null): Checked {
  const result: Checked = { segments: [], problem: null, numbers: 0, grounded: 0, factIds: [], evidenceHits: 0, irrelevant: [] };
  const fail = (reason: RejectReason) => (result.problem ??= reason);
  const moneyFacts = [...g.facts.values()].filter((f) => f.kind === "money" || f.kind === "unit_price");
  const relevant = (f: Fact) => g.relevant?.(f) ?? true;
  // A correctly grounded value that answers a different question is rejected like an unverified one.
  const irrelevant = (f: Fact) => {
    result.irrelevant.push(f.id);
    fail("irrelevant_value");
  };

  // 1. Placeholders → fact segments; a redundant currency or unit after them must agree and is dropped.
  const parts: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    parts.push({ text: text.slice(last, m.index) });
    const fact = g.facts.get(m[1]);
    let end = m.index + m[0].length;
    if (!fact) { fail("unknown_fact"); last = end; continue; }
    if (!relevant(fact)) irrelevant(fact);
    const rest = text.slice(end);
    const currency = rest.match(AFTER_CURRENCY);
    const unit = rest.match(AFTER_UNIT);
    if (currency) {
      if (fact.currency && CURRENCY[currency[1].toLowerCase()] !== fact.currency) fail("currency_mismatch");
      end += currency[0].length;
    } else if (unit && fact.kind === "quantity") {
      if (fact.unit && UNITS[unit[1].toLowerCase()] !== fact.unit) fail("unit_mismatch");
      end += unit[0].length;
    }
    parts.push({ fact: fact.id });
    result.factIds.push(fact.id);
    last = end;
  }
  parts.push({ text: text.slice(last) });

  // 2. Literal numbers in the remaining text.
  for (const part of parts) {
    if ("fact" in part) { result.segments.push(part); continue; }
    let literal = part.text;
    for (const m of literal.matchAll(DATE)) {
      result.numbers++;
      const iso = m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6]}-${m[5].padStart(2, "0")}-${m[4].padStart(2, "0")}`;
      const inEvidence = evidence && [...evidence].some((e) => e === iso);
      if (g.dates.has(iso) || inEvidence || g.question.has(iso)) result.grounded++;
      else fail("unsupported_number");
    }
    literal = literal.replace(DATE, (s) => " ".repeat(s.length));
    let cursor = 0;
    for (const m of literal.matchAll(NUMBER)) {
      result.numbers++;
      const value = norm(m[1]);
      const before = literal.slice(0, m.index);
      const after = literal.slice(m.index + m[0].length);
      const currencyAfter = after.match(AFTER_CURRENCY);
      const currencyBefore = before.match(BEFORE_CURRENCY);
      const currency = currencyAfter ? CURRENCY[currencyAfter[1].toLowerCase()] : currencyBefore ? CURRENCY[currencyBefore[1].toLowerCase()] : null;
      const inEvidence = !!(value && evidence?.has(value));
      if (inEvidence) result.evidenceHits++;
      if (!value) { fail("unsupported_number"); continue; }
      if (currency) {
        const equal = moneyFacts.filter((f) => compare(f.value, value) === 0 && f.currency === currency);
        const same = equal.find(relevant) ?? equal[0];
        if (same && !relevant(same)) irrelevant(same);
        if (same) {
          // Replace "114 800,00 Kč" with the fact itself.
          const start = currencyBefore ? m.index - currencyBefore[0].length : m.index;
          const stop = m.index + m[0].length + (currencyAfter ? currencyAfter[0].length : 0);
          result.segments.push({ text: part.text.slice(cursor, start) }, { fact: same.id });
          result.factIds.push(same.id);
          cursor = stop;
          result.grounded++;
        } else if (moneyFacts.some((f) => compare(f.value, value) === 0)) fail("currency_mismatch");
        else if (inEvidence) result.grounded++;
        else fail("unverified_amount");
        continue;
      }
      const small = /^\d{1,2}$/.test(value) && Number(value) <= 12;
      // A bare number equal to a value that does not answer the question ("ELMAT: 7850") is that value, not a count.
      const valued = [...g.facts.values()].filter((f) => ["money", "unit_price", "percent"].includes(f.kind) && compare(f.value, value) === 0);
      if (!small && !g.question.has(value) && valued.length && !valued.some(relevant)) { irrelevant(valued[0]); continue; }
      if (g.question.has(value) || g.data.has(value) || inEvidence || small || [...g.facts.values()].some((f) => compare(f.value, value) === 0)) result.grounded++;
      else fail("unsupported_number");
    }
    result.segments.push({ text: part.text.slice(cursor) });
  }
  result.segments = result.segments.filter((s) => !("text" in s) || s.text.length);
  return result;
}

/** Rejected text is shown to the user as removed: its amounts and fact references are not, since nothing vouches for them. */
export const redact = (text: string) => text.replace(PLACEHOLDER, "…").replace(/\d(?:[\d\s   .,]*\d)?/g, "…");

const sentences = (text: string) => text.split(/(?<=[.!?…])\s+(?=[\p{Lu}\p{N}{])/u).map((s) => s.trim()).filter(Boolean);
const EMPTY_SUMMARY = { cs: "Část odpovědi nebylo možné ověřit podle nástrojů a zdrojů, proto byla vynechána.", en: "Parts of the answer could not be verified against tool results or sources and were removed." };

export async function verifyAnswer(input: VerifyInput): Promise<Omit<VerifiedAnswer, "tables" | "ungrounded" | "facts"> & { referencedFacts: string[]; irrelevantFacts: string[] }> {
  const { answer } = input;
  const data = new Set<string>();
  const dates = new Set<string>();
  collectNumbers(input.toolData, data, dates);
  const question = numbersIn(input.question);
  for (const m of input.question.matchAll(/\d{4}-\d{2}-\d{2}/g)) question.add(m[0]);
  const g: Grounding = { facts: input.facts, question, data, dates, relevant: input.relevant };
  const rejected: Rejected[] = [];
  const irrelevant = new Set<string>();
  const checks = { numbers: { checked: 0, grounded: 0, rejected: 0 }, citations: { checked: 0, valid: 0, invalid: 0 }, facts: { referenced: 0, unknown: 0 } };
  const referenced = new Set<string>();
  const tally = (c: Checked) => {
    c.irrelevant.forEach((id) => irrelevant.add(id));
    checks.numbers.checked += c.numbers;
    checks.numbers.grounded += c.grounded;
    if (c.problem && c.problem !== "unknown_fact") checks.numbers.rejected++;
    if (c.problem === "unknown_fact") checks.facts.unknown++;
  };
  const accept = (c: Checked) => c.factIds.forEach((f) => referenced.add(f));

  const summary: Segment[] = [];
  for (const sentence of sentences(answer.summary)) {
    const c = checkText(sentence, g, null);
    tally(c);
    if (c.problem) rejected.push({ field: "summary", text: sentence, reason: c.problem });
    else {
      accept(c);
      if (summary.length) summary.push({ text: " " });
      summary.push(...c.segments);
    }
  }

  const claims: AnswerClaim[] = [];
  for (const claim of answer.claims) {
    const citations: AnswerCitation[] = [];
    const evidenceText: string[] = [];
    let quoted = false;
    for (const citation of claim.citations) {
      checks.citations.checked++;
      const r = await input.resolve(citation);
      if (!r.valid) {
        checks.citations.invalid++;
        rejected.push({ field: "citation", text: claim.text, reason: "invalid_citation" });
        continue;
      }
      checks.citations.valid++;
      citations.push({ source: r.source, status: r.status, label: r.label, ...(r.quote ? { quote: r.quote } : {}) });
      evidenceText.push(r.text);
      quoted ||= !!r.quote;
    }
    const evidence = new Set<string>();
    for (const text of evidenceText) {
      numbersIn(text).forEach((n) => evidence.add(n));
      for (const m of text.matchAll(/\d{4}-\d{2}-\d{2}/g)) evidence.add(m[0]);
    }
    const c = checkText(claim.text, g, citations.length ? evidence : null);
    tally(c);
    let problem = c.problem;
    if (!problem && (claim.type === "calculation" || claim.type === "numeric") && !c.factIds.length) problem = "no_tool_result";
    if (!problem && claim.type === "document" && !citations.length) problem = claim.citations.length ? "invalid_citation" : "no_valid_citation";
    if (problem) {
      rejected.push({ field: `claim:${claim.type}`, text: claim.text, reason: problem });
      continue;
    }
    accept(c);
    const literalNumbers = c.numbers - c.factIds.length;
    claims.push({
      type: claim.type,
      segments: c.segments,
      citations,
      numbersInEvidence: citations.length && literalNumbers > 0 ? c.evidenceHits >= literalNumbers : null,
      verification: claim.type === "calculation" || claim.type === "numeric" ? "verified_calculation"
        : claim.type === "document" ? (quoted ? "quote_verified" : "citation_resolved")
        : claim.type,
    });
  }

  const list = (field: string, items: string[]) => items.flatMap((text) => {
    const c = checkText(text, g, null);
    tally(c);
    if (c.problem) { rejected.push({ field, text, reason: c.problem }); return []; }
    accept(c);
    // Lists are rendered as text: facts are expanded server-side, never by the model.
    return [c.segments.map((s) => ("text" in s ? s.text : input.facts.get(s.fact)!.display)).join("")];
  });
  const assumptions = list("assumptions", answer.assumptions);
  const missingInformation = list("missingInformation", answer.missingInformation);
  const conflicts = list("conflicts", answer.conflicts);
  const nextSteps = list("nextSteps", answer.nextSteps);

  // Redacted for display, and kept out of history and memory as well.
  for (const r of rejected) r.text = redact(r.text);
  checks.facts.referenced = referenced.size;
  let status: VerifiedAnswer["status"] = answer.status;
  const clarification = answer.clarification && answer.status === "needs_clarification" ? { question: answer.clarification.question, options: answer.clarification.options } : null;
  if (status === "needs_clarification" && !clarification) status = "partial";
  const material = summary.length > 0 || claims.length > 0;
  if (!material && (status === "answered" || status === "partial")) status = "insufficient_evidence";
  else if (rejected.length && status === "answered") status = "partial";
  const language: Language = answer.language;
  const fallback = irrelevant.size && input.notice ? input.notice : EMPTY_SUMMARY[language];
  return {
    status, language,
    summary: summary.length ? summary : [{ text: clarification?.question ?? fallback }],
    claims, assumptions, missingInformation, conflicts, nextSteps, clarification, rejected, checks,
    referencedFacts: [...referenced], irrelevantFacts: [...irrelevant].filter((id) => !referenced.has(id)),
  };
}
