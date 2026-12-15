import { readFileSync } from "node:fs";
import { extractTerms } from "../../src/server/commercial/extract.ts";
import { termReview } from "../../src/lib/commercial/review.ts";
import { applyCommercialTerms } from "../../src/lib/commercial/resolve.ts";
import { isFact, type Rule, type StoredTerm, type TermProposal } from "../../src/lib/commercial/terms.ts";
import { caseInput, type Case } from "../../src/lib/procurement/dataset.ts";
import { compareOffers } from "../../src/lib/procurement/engine.ts";
import { modelTerms } from "../../src/server/commercial/model.ts";
import { commercialTermsClientFromEnv } from "../../src/server/ai/config.ts";
import type { AiCallRecord } from "../../src/server/ai/client.ts";
import { pricesFromEnv } from "../../src/server/ai/pricing.ts";

type Example = [string, string | null, string?, (string | null)?, (string | null)?, string?];
const segment = (text: string, product = false) => ({
  text,
  rowIds: ["r1"],
  cellIds: ["r1c1"],
  productRowId: product ? "r1" : null,
  locator: "A1",
  blockId: "b",
});
function primary(r: Rule) {
  switch (r.kind) {
    case "threshold":
    case "charge":
      return String(Number(r.amount.amount));
    case "quantity":
    case "availability":
      return r.quantity;
    case "early_payment":
    case "discount":
      return r.percent;
    case "days":
      return String(r.days);
    case "date":
      return r.date;
    case "vat":
      return r.vat;
    default:
      return null;
  }
}
function qualifier(t: TermProposal) {
  const r = t.rule;
  if (t.flags.includes("instruction_like")) return "instruction_like";
  switch (r.kind) {
    case "threshold":
      return r.comparator;
    case "days":
      return r.dayKind;
    case "charge":
      return r.below?.amount;
    case "discount":
      return r.fromQuantity?.quantity ?? r.fromAmount?.amount;
  }
}
const live = process.argv.includes("--paid-synthetic");
const calls: AiCallRecord[] = [];
function benchmark() {
  const provider = process.env.AI_COMMERCIAL_TERMS_PROVIDER ?? "",
    model = process.env.AI_COMMERCIAL_TERMS_MODEL;
  const budget = Number(process.env.BENCHMARK_USD);
  if (!["openai", "anthropic", "gemini"].includes(provider) || !model || !(budget > 0 && budget <= 10) || process.env.CI)
    throw Error("Explicit model, provider and budget (0,10] required outside CI");
  const price = pricesFromEnv()[provider + ":" + model];
  if (!price || ![price.input, price.output].every((x) => Number.isFinite(Number(x)) && Number(x) > 0))
    throw Error("Missing price");
  // Fixed synthetic dev set. Reserve 32k input plus the adapter's 16k output per call.
  const reserve =
    (32000 * Math.max(Number(price.input), Number(price.cachedInput ?? 0)) + 16000 * Number(price.output)) / 1e6;
  const client = commercialTermsClientFromEnv({
    ...process.env,
    AI_COMMERCIAL_TERMS_MAX_ATTEMPTS: "1",
    AI_COMMERCIAL_TERMS_FALLBACK: "",
    AI_ANTHROPIC_REFUSAL_FALLBACK: "false",
  })!;
  return async (seg: ReturnType<typeof segment>) => {
    if (!((calls.length + 1) * reserve <= budget)) throw Error("Insufficient remaining budget");
    const answer = await modelTerms(client, [seg], { calls });
    if (calls.at(-1)?.costUsd == null || Number(calls.at(-1)?.costUsd) > reserve) throw Error("Unknown or unexpected cost");
    return answer.terms;
  };
}
const model = live ? benchmark() : null;
const real = process.argv.includes("--authorized-local");
if (real && live) throw Error("Only synthetic dev data may go to providers");
for (const split of real ? ["local"] : live ? ["dev"] : ["dev", "held-out"]) {
  const rows: Example[] = JSON.parse(
    readFileSync(
      real ? process.argv[process.argv.indexOf("--authorized-local") + 1] : new URL(split + ".json", import.meta.url),
      "utf8",
    ),
  );
  if (real && (rows.length < 300 || rows.length > 500)) throw Error("Expected 300–500 annotated lines");
  let tp = 0,
    predicted = 0,
    expected = 0,
    falseApproval = 0;
  const metrics: Record<string, { correct: number; total: number }> = {};
  const misses: number[] = [];
  for (const [i, [text, type, kind, value, condition, scope]] of rows.entries()) {
    const seg = segment(text, scope === "product");
    const found = model ? await model(seg) : extractTerms([seg]);
    const t = found.find((t) => t.type === type);
    predicted += found.length;
    expected += Number(!!type);
    tp += Number(!!t);
    const check = (name: string, pass: boolean) => {
      const m = (metrics[name] ??= { correct: 0, total: 0 });
      m.total++;
      m.correct += Number(pass);
      if (!pass) misses.push(i + 1);
    };
    if (found.length !== Number(!!type) || !!type !== !!t) misses.push(i + 1);
    if (!type || value === null) check("unknown", type ? !!t && t.rule.kind === "text" : !found.length);
    if (type) {
      check("rule", t?.rule.kind === kind);
      check("scope", t?.scope.level === (scope ?? "offer") && t.scope.sourceRowId === seg.productRowId);
      check(
        "citation",
        !!t &&
          t.source.cellIds.includes("r1c1") &&
          t.source.locator === "A1" &&
          text.includes(t.source.excerpt) &&
          !!t.source.value &&
          text.includes(t.source.value),
      );
      if (value != null) check(/^\d+(\.\d+)?$/.test(value) ? "numeric" : "value", !!t && primary(t.rule) === value);
      if (condition) check("conditions", !!t && qualifier(t) === condition);
    }
    falseApproval += found.filter((p) => isFact(termReview(p.key, []).status)).length;
  }
  console.log(
    JSON.stringify({
      split,
      rows: rows.length,
      precision: predicted ? tp / predicted : 0,
      recall: expected ? tp / expected : 0,
      metrics,
      falseApproval,
      misses: [...new Set(misses)],
      ...(live ? { calls: calls.length, costUsd: calls.reduce((n, c) => n + Number(c.costUsd), 0) } : {}),
    }),
  );
  if (!live && !real && (misses.length || falseApproval)) process.exitCode = 1;
}
const sample: Case = JSON.parse(readFileSync(new URL("../procurement/scenarios.json", import.meta.url), "utf8")).cases[0];
function impact(amounts: number[], status: StoredTerm["status"]) {
  const input = caseInput(sample);
  const offer = input.offers[1];
  offer.deliveryFee = { state: "unknown", reason: "not_stated" };
  const terms = amounts.map((n, i): StoredTerm => {
    const p = extractTerms([segment("Doprava " + n + " Kč bez DPH")])[0];
    return {
      ...p,
      status,
      id: String(i),
      supplierId: offer.supplierId,
      documentVersionId: offer.id,
      documentId: offer.documentId,
      runId: offer.runId,
      proposed: p,
      reviewedAt: null,
      reviewedBy: null,
      basis: "test",
      note: null,
    };
  });
  const result = applyCommercialTerms(
    offer,
    input.lines.filter((l) => l.offerId === offer.id),
    terms,
    input.asOf,
  );
  input.offers[1] = result.offer;
  return { fee: result.offer.deliveryFee, winner: compareOffers(input).suppliers.find((s) => s.rank === 1)?.offerId };
}
const conflict = impact([20, 70], "approved").fee,
  pending = impact([20], "proposed").fee;
const checks = {
  cheap: impact([20], "approved").winner === "B",
  winnerChanges: impact([70], "corrected").winner === "A",
  conflict: conflict.state === "unknown" && conflict.reason === "conflicting",
  pending: pending.state === "unknown" && pending.reason === "pending_review",
};
console.log(checks);
if (Object.values(checks).includes(false)) process.exitCode = 1;
