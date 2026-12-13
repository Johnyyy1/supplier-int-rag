import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { createModelClient, type AiCallRecord } from "./client.ts";
import type { ModelProvider } from "./core.ts";
import { pricesFromEnv } from "./pricing.ts";
import { anthropicAdapter, geminiAdapter, ollamaAdapter, openaiAdapter } from "./providers.ts";

/**
 * Live provider checks. Off by default: the standard suite never calls a
 * model. Opt in per provider, e.g.
 *   AI_LIVE_TESTS=ollama npm test
 *   AI_LIVE_TESTS=openai AI_LIVE_OPENAI_MODEL=<model> OPENAI_API_KEY=… npm test   (paid)
 * One short synthetic request per provider; no supplier document is sent.
 */
const enabled = new Set((process.env.AI_LIVE_TESTS ?? "").split(",").map((s) => s.trim()).filter(Boolean));

const live: Record<string, () => ModelProvider | null> = {
  ollama: () => ollamaAdapter({ model: process.env.AI_LIVE_OLLAMA_MODEL ?? process.env.OLLAMA_MODEL ?? "qwen3.5:9b", baseUrl: process.env.OLLAMA_URL }),
  openai: () => (process.env.AI_LIVE_OPENAI_MODEL ? openaiAdapter({ model: process.env.AI_LIVE_OPENAI_MODEL, apiKey: process.env.OPENAI_API_KEY }) : null),
  anthropic: () => (process.env.AI_LIVE_ANTHROPIC_MODEL ? anthropicAdapter({ model: process.env.AI_LIVE_ANTHROPIC_MODEL, apiKey: process.env.ANTHROPIC_API_KEY }) : null),
  gemini: () => (process.env.AI_LIVE_GEMINI_MODEL ? geminiAdapter({ model: process.env.AI_LIVE_GEMINI_MODEL, apiKey: process.env.GEMINI_API_KEY }) : null),
};

const Answer = z.object({ unit_price_cell: z.string().nullable(), currency_cell: z.string().nullable() });

for (const [name, make] of Object.entries(live)) {
  const provider = enabled.has(name) ? make() : null;
  test(`live ${name}: structured output, usage and latency`, { skip: provider ? false : `set AI_LIVE_TESTS=${name}${name === "ollama" ? "" : ` and AI_LIVE_${name.toUpperCase()}_MODEL`}` }, async () => {
    const calls: AiCallRecord[] = [];
    const client = createModelClient({ workload: "extraction", primary: provider!, fallbacks: [], timeoutMs: 120_000, maxAttempts: 2 }, { prices: pricesFromEnv() });
    const output = await client.generate({
      system: "Answer with cell ids only, or null.",
      prompt: 'Cells: r1c1="Kabel CYKY-J 3x2,5" | r1c2="18,20" | r1c3="CZK". Which cell holds the unit price, and which the currency?',
      schema: Answer,
      promptVersion: "live-check@1",
      calls,
    });
    assert.equal(output.unit_price_cell, "r1c2");
    assert.equal(output.currency_cell, "r1c3");
    assert.equal(calls[0].outcome, "ok");
    assert.ok(calls[0].latencyMs > 0);
    console.log(JSON.stringify({ live: name, ...calls[0] }));
  });
}
