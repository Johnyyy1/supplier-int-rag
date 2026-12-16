// Copilot inference cost model for pilot sizing (docs/inference-economics.md).
// Estimates only: list prices times assumed usage. Not a measurement, not billing.
//
//   node scripts/cost-model.ts [--input 28990] [--output 1368] [--cached-share 0]
//        [--tiers small:5:10,medium:25:10,large:100:10] [--workdays 21]
//
// Token defaults are the measured Qwen 3.5 9B means from M4 (docs/m4-engineering-report.md);
// other models tokenize differently. Prices: built-in verified list prices plus AI_PRICING_JSON.
// A tier is name:users:turnsPerUserPerWorkday.
import { parseArgs } from "node:util";
import { estimateCost, pricesFromEnv } from "../src/server/ai/pricing.ts";
import type { ProviderName } from "../src/server/ai/core.ts";
import { mul, trim } from "../src/server/pipeline/numbers.ts";

const { values: a } = parseArgs({ options: {
  input: { type: "string", default: "28990" }, output: { type: "string", default: "1368" }, "cached-share": { type: "string", default: "0" },
  tiers: { type: "string", default: "small:5:10,medium:25:10,large:100:10" }, workdays: { type: "string", default: "21" },
} });
const inputTokens = Number(a.input), outputTokens = Number(a.output), cachedShare = Number(a["cached-share"]);
if (![inputTokens, outputTokens].every((n) => Number.isInteger(n) && n >= 0) || !(cachedShare >= 0 && cachedShare <= 1)) throw new Error("--input/--output must be whole numbers, --cached-share between 0 and 1");
const cached = Math.round(inputTokens * cachedShare);
// shortcut: one turn is priced as one call; a turn is several calls, so a long-prompt tier triggers per call, not per turn sum.
const usage = { inputTokens: inputTokens - cached, outputTokens, cachedInputTokens: cached };
const tiers = a.tiers!.split(",").map((t) => { const [name, users, turns] = t.split(":"); return { name, turnsPerMonth: Number(users) * Number(turns) * Number(a.workdays) }; });

const rows = Object.entries(pricesFromEnv()).map(([key, price]) => {
  const [provider, model] = key.split(":") as [ProviderName, string];
  const perTurn = estimateCost(provider, model, usage, { [key]: price });
  return {
    model: key, verifiedAt: price.verifiedAt ?? "UNVERIFIED", perTurnUsd: perTurn ?? "unknown",
    ...Object.fromEntries(tiers.map((t) => [`${t.name} (${t.turnsPerMonth} turns/mo)`, perTurn === null ? "unknown" : trim(mul(perTurn, String(t.turnsPerMonth)))])),
  };
});
console.log(`Per turn: ${usage.inputTokens} input, ${usage.cachedInputTokens} cached input, ${usage.outputTokens} output tokens (assumed). USD, list price, before tax.`);
console.table(rows);
console.log(`Local inference (Ollama) has no API cost; hardware and operations are not modelled.`);
