import { add, div, mul, trim } from "../pipeline/numbers.ts";
import type { ProviderName, Usage } from "./core.ts";

type Env = Record<string, string | undefined>;

/** USD per million tokens, as decimal strings. */
export interface Price {
  input: string;
  output: string;
  cachedInput?: string;
  source: string;
  /** YYYY-MM-DD the price was last checked on the provider's official page; paid benchmarks require a recent one. */
  verifiedAt?: string;
  /** Higher prices for a request whose whole prompt (input plus cached) exceeds overTokens. */
  longPrompt?: { overTokens: number; input: string; output: string; cachedInput?: string };
}

const ANTHROPIC_PRICING = "https://platform.claude.com/docs/en/about-claude/pricing (list price, global routing)";

/**
 * Only prices with a known source are listed. Anything else reports cost as
 * unknown (null) until it is configured with AI_PRICING_JSON, e.g.
 * {"openai:<model>": {"input": "1.25", "output": "10", "cachedInput": "0.125", "source": "price page, 2026-12-01"}}.
 * Estimates only: invoices are authoritative.
 */
export const DEFAULT_PRICES: Record<string, Price> = {
  "anthropic:claude-opus-5-5": { input: "4", output: "20", cachedInput: "0.2", source: ANTHROPIC_PRICING, verifiedAt: "2026-12-16" },
  "anthropic:claude-sonnet-5-5": { input: "2", output: "10", cachedInput: "0.1", source: ANTHROPIC_PRICING, verifiedAt: "2026-12-16" },
  "anthropic:claude-haiku-5-5": {
    input: "0.1", output: "0.5", cachedInput: "0.01", source: ANTHROPIC_PRICING, verifiedAt: "2026-12-16",
    longPrompt: { overTokens: 100_000, input: "0.5", output: "2.5", cachedInput: "0.05" },
  },
};

export function pricesFromEnv(env: Env = process.env): Record<string, Price> {
  if (!env.AI_PRICING_JSON) return DEFAULT_PRICES;
  return { ...DEFAULT_PRICES, ...(JSON.parse(env.AI_PRICING_JSON) as Record<string, Price>) };
}

/** Estimated USD cost of one call, or null when the price (or usage) is unknown. Local inference has no API cost. */
export function estimateCost(provider: ProviderName, model: string, usage: Usage | null, prices: Record<string, Price>): string | null {
  if (provider === "ollama" || provider === "mock") return "0";
  const listed = prices[`${provider}:${model}`];
  if (!listed || !usage) return null;
  const long = listed.longPrompt && usage.inputTokens + usage.cachedInputTokens > listed.longPrompt.overTokens ? listed.longPrompt : null;
  const price = long ? { ...listed, ...long } : listed;
  if (usage.cachedInputTokens > 0 && !price.cachedInput) return null;
  const perToken = (perMillion: string, tokens: number) => div(mul(perMillion, String(tokens)), "1000000", 8);
  const parts = [perToken(price.input, usage.inputTokens), perToken(price.output, usage.outputTokens), perToken(price.cachedInput ?? "0", usage.cachedInputTokens)];
  return trim(parts.reduce(add));
}
