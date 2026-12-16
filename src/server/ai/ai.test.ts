import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { z } from "zod";
import { processDocument } from "../pipeline/process.ts";
import { createModelClient, summarizeCalls, type AiCallRecord, type WorkloadConfig } from "./client.ts";
import { describeWorkload, workloadFromEnv, workloadSpec } from "./config.ts";
import { ProviderError, type ModelProvider } from "./core.ts";
import { DEFAULT_PRICES, estimateCost } from "./pricing.ts";
import { anthropicAdapter, geminiAdapter, mockAdapter, ollamaAdapter, openaiAdapter } from "./providers.ts";

const Schema = z.object({ value: z.string().nullable() });
const request = { system: "sys", prompt: "SECRET DOCUMENT TEXT", schema: Schema };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Records each request and answers from a script. */
function fakeFetch(answer: (url: string, body: Record<string, unknown>) => Response | Promise<Response>) {
  const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (init?.signal?.aborted) throw init.signal.reason;
    const body = JSON.parse(String(init?.body ?? "{}"));
    seen.push({ url, headers: new Headers(init?.headers), body });
    return answer(url, body);
  }) as typeof fetch;
  return { impl, seen };
}

// --- Shared provider contract: every adapter must map the same situations to the same codes. ---

interface Contract {
  make: (fetchImpl: typeof fetch) => ModelProvider;
  ok: (text: string) => unknown;
  truncated: unknown;
  refused: unknown;
  /** Where the adapter put the JSON schema in the request body. */
  schemaIn: (body: Record<string, unknown>) => unknown;
  expectedUsage: { inputTokens: number; outputTokens: number; cachedInputTokens: number };
  error: (type: string) => unknown;
}

const contracts: Record<string, Contract> = {
  ollama: {
    make: (f) => ollamaAdapter({ model: "m", fetch: f }),
    ok: (text) => ({ model: "m", message: { content: text }, done_reason: "stop", prompt_eval_count: 12, eval_count: 3 }),
    truncated: { message: { content: "{" }, done_reason: "length" },
    refused: null, // Ollama has no refusal signal
    schemaIn: (b) => b.format,
    expectedUsage: { inputTokens: 12, outputTokens: 3, cachedInputTokens: 0 },
    error: (type) => ({ error: type }),
  },
  openai: {
    make: (f) => openaiAdapter({ model: "m", apiKey: "sk-test", fetch: f }),
    ok: (text) => ({ model: "m-2026", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 12, output_tokens: 3, input_tokens_details: { cached_tokens: 2 } } }),
    truncated: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] },
    refused: { status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] },
    schemaIn: (b) => (b.text as { format: { schema: unknown; strict: boolean } }).format.strict && (b.text as { format: { schema: unknown } }).format.schema,
    expectedUsage: { inputTokens: 10, outputTokens: 3, cachedInputTokens: 2 },
    error: (type) => ({ error: { type, message: type } }),
  },
  gemini: {
    make: (f) => geminiAdapter({ model: "m", apiKey: "g-test", fetch: f }),
    ok: (text) => ({ modelVersion: "m-001", candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 2, thoughtsTokenCount: 1 } }),
    truncated: { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "{" }] } }] },
    refused: { promptFeedback: { blockReason: "SAFETY" } },
    schemaIn: (b) => (b.generationConfig as { responseJsonSchema: unknown }).responseJsonSchema,
    expectedUsage: { inputTokens: 12, outputTokens: 3, cachedInputTokens: 0 },
    error: (type) => ({ error: { status: type, message: type } }),
  },
  anthropic: {
    make: (f) => anthropicAdapter({ model: "claude-test", apiKey: "a-test", fetch: f }),
    ok: (text) => ({ id: "msg_1", type: "message", role: "assistant", model: "claude-test", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 0 } }),
    truncated: { id: "msg_2", type: "message", role: "assistant", model: "claude-test", content: [{ type: "text", text: "{\"value\": \"tru" }], stop_reason: "max_tokens", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
    refused: { id: "msg_3", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: "refusal", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } },
    schemaIn: (b) => (b.output_config as { format: { schema: unknown } }).format.schema,
    expectedUsage: { inputTokens: 12, outputTokens: 3, cachedInputTokens: 0 },
    error: (type) => ({ type: "error", error: { type, message: type } }),
  },
};

for (const [name, c] of Object.entries(contracts)) {
  test(`${name} adapter: structured success, schema in request, usage normalized`, async () => {
    const { impl, seen } = fakeFetch(() => json(c.ok('{"value":"42"}')));
    const result = await c.make(impl).call(request);
    assert.deepEqual(result.output, { value: "42" });
    assert.deepEqual({ ...result.usage, reasoningTokens: undefined }, { ...c.expectedUsage, reasoningTokens: undefined });
    assert.ok(result.servedModel);
    const schema = c.schemaIn(seen[0].body) as { properties?: unknown };
    assert.ok(schema?.properties, "the provider receives the JSON schema");
  });

  test(`${name} adapter: failures map to normalized codes`, async () => {
    const cases: [Response | (() => never), string, boolean][] = [
      [json(c.error("rate_limit_error"), 429, { "retry-after": "7" }), "rate_limited", true],
      [json(c.error("overloaded_error"), 503), "unavailable", true],
      [json(c.error("authentication_error"), 401), "auth", false],
      [json(c.error("invalid_request_error"), 400), "bad_request", false],
      [json(c.ok('{"value": 42}')), "invalid_output", true],
      [json(c.ok("not json")), "invalid_output", true],
      [json(c.truncated), "truncated", false],
      [() => { throw new TypeError("fetch failed"); }, "unavailable", true],
    ];
    if (c.refused) cases.push([json(c.refused), "refused", false]);
    for (const [answer, code, retryable] of cases) {
      const { impl } = fakeFetch(() => (typeof answer === "function" ? answer() : answer.clone()));
      const error = await c.make(impl).call(request).then(() => null, (e: unknown) => e);
      assert.ok(error instanceof ProviderError, `${name}/${code}: got ${String(error)}`);
      assert.equal(error.code, code, `${name}: ${error.message}`);
      assert.equal(error.retryable, retryable);
      if (code === "rate_limited") assert.equal(error.retryAfterMs, 7000);
    }
  });

  test(`${name} adapter: cancellation propagates as an abort, not a provider failure`, async () => {
    const { impl } = fakeFetch(() => json(c.ok('{"value":"x"}')));
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    const error = await c.make(impl).call({ ...request, signal: controller.signal }).then(() => null, (e: unknown) => e);
    assert.ok(error && !(error instanceof ProviderError && error.code !== "cancelled"), String(error));
  });
}

test("commercial adapters without credentials fail as configuration errors", async () => {
  for (const make of [() => openaiAdapter({ model: "m" }), () => geminiAdapter({ model: "m" })]) {
    const error = await make().call(request).then(() => null, (e: unknown) => e);
    assert.ok(error instanceof ProviderError && error.code === "config" && !error.retryable);
  }
});

// --- Client policies: retries, timeouts, cancellation, fallback, telemetry, cost. ---

/** A provider that answers from a script of results, one per call. */
function scripted(name: string, script: (ProviderError | string | "hang")[], extra: Partial<ModelProvider> = {}) {
  let calls = 0;
  const provider: ModelProvider = {
    ...mockAdapter(() => ""),
    model: name,
    ...extra,
    async call(req) {
      const step = script[Math.min(calls++, script.length - 1)];
      if (step === "hang") return new Promise((_, reject) => req.signal?.addEventListener("abort", () => reject(req.signal!.reason)));
      if (step instanceof ProviderError) throw step;
      return { output: req.schema.parse(JSON.parse(step)), usage: { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 0 }, servedModel: name };
    },
  };
  return { provider, count: () => calls };
}
const config = (primary: ModelProvider, extra: Partial<WorkloadConfig> = {}): WorkloadConfig => ({ workload: "extraction", primary, fallbacks: [], timeoutMs: 1000, maxAttempts: 3, ...extra });
const noSleep = { sleep: async () => {}, baseDelayMs: 10 };

test("retryable failures back off and succeed; the record counts attempts", async () => {
  const delays: number[] = [];
  const { provider, count } = scripted("p", [new ProviderError("x", "unavailable"), new ProviderError("x", "invalid_output"), '{"value":"ok"}']);
  const calls: AiCallRecord[] = [];
  const out = await createModelClient(config(provider), { sleep: async (ms) => void delays.push(ms), baseDelayMs: 100 }).generate({ ...request, calls, promptVersion: "p@1", traceId: "t1" });
  assert.deepEqual(out, { value: "ok" });
  assert.equal(count(), 3);
  assert.ok(delays[0] <= 100 && delays[1] <= 200, `jittered exponential backoff ${delays}`);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].attempts, 3);
  assert.equal(calls[0].outcome, "ok");
  assert.equal(calls[0].traceId, "t1");
  assert.equal(calls[0].promptVersion, "p@1");
  assert.ok(!JSON.stringify(calls).includes("SECRET"), "records never contain prompt text");
});

test("Retry-After is honored, and a long one is left to the job queue", async () => {
  const delays: number[] = [];
  const short = scripted("p", [new ProviderError("x", "rate_limited", { retryAfterMs: 1500 }), '{"value":"ok"}']);
  await createModelClient(config(short.provider), { sleep: async (ms) => void delays.push(ms) }).generate(request);
  assert.deepEqual(delays, [1500]);

  const long = scripted("p", [new ProviderError("x", "rate_limited", { retryAfterMs: 120_000 })]);
  await assert.rejects(createModelClient(config(long.provider), noSleep).generate(request), { code: "rate_limited" });
  assert.equal(long.count(), 1);
});

test("non-retryable failures are not retried and never fall back", async () => {
  const fallback = scripted("f", ['{"value":"fallback"}']);
  for (const code of ["refused", "truncated", "auth", "bad_request"] as const) {
    const primary = scripted("p", [new ProviderError("x", code)]);
    await assert.rejects(createModelClient(config(primary.provider, { fallbacks: [fallback.provider] }), noSleep).generate(request), { code });
    assert.equal(primary.count(), 1);
  }
  assert.equal(fallback.count(), 0);
});

test("timeouts are per attempt and retried", async () => {
  const { provider, count } = scripted("p", ["hang", "hang", '{"value":"late"}']);
  const out = await createModelClient(config(provider, { timeoutMs: 20 }), noSleep).generate(request);
  assert.deepEqual(out, { value: "late" });
  assert.equal(count(), 3);
  const stuck = scripted("p", ["hang"]);
  await assert.rejects(createModelClient(config(stuck.provider, { timeoutMs: 20, maxAttempts: 2 }), noSleep).generate(request), { code: "timeout" });
});

test("cancellation stops at once: no retry, no fallback", async () => {
  const primary = scripted("p", ["hang"]);
  const fallback = scripted("f", ['{"value":"x"}']);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 10);
  const calls: AiCallRecord[] = [];
  await assert.rejects(createModelClient(config(primary.provider, { fallbacks: [fallback.provider] }), noSleep).generate({ ...request, signal: controller.signal, calls }), { code: "cancelled" });
  assert.equal(primary.count(), 1);
  assert.equal(fallback.count(), 0);
  assert.equal(calls[0].outcome, "cancelled");
});

test("an exhausted primary falls back in order, and both calls are recorded", async () => {
  const primary = scripted("p", [new ProviderError("x", "unavailable")]);
  const fallback = scripted("f", ['{"value":"from fallback"}']);
  const calls: AiCallRecord[] = [];
  const out = await createModelClient(config(primary.provider, { fallbacks: [fallback.provider], maxAttempts: 2 }), noSleep).generate({ ...request, calls });
  assert.deepEqual(out, { value: "from fallback" });
  assert.deepEqual(calls.map((c) => [c.model, c.outcome, c.attempts, c.fallbackFrom]), [["p", "unavailable", 2, null], ["f", "ok", 1, "mock:p"]]);
});

test("programming errors are not treated as provider failures", async () => {
  const provider = { ...mockAdapter(() => ""), call: async () => { throw new TypeError("bug"); } } as ModelProvider;
  await assert.rejects(createModelClient(config(provider), noSleep).generate(request), TypeError);
});

test("cost estimates use exact decimals and stay unknown without a price", () => {
  const prices = { "anthropic:claude-opus-5-5": { input: "4", output: "20", cachedInput: "0.2", source: "test" } };
  assert.equal(estimateCost("anthropic", "claude-opus-5-5", { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 2000 }, prices), "0.0144");
  // Haiku 5.5 bills a prompt over 100K tokens at its higher prices, cached part included.
  assert.equal(estimateCost("anthropic", "claude-haiku-5-5", { inputTokens: 90_000, outputTokens: 1000, cachedInputTokens: 0 }, DEFAULT_PRICES), "0.0095");
  assert.equal(estimateCost("anthropic", "claude-haiku-5-5", { inputTokens: 90_000, outputTokens: 1000, cachedInputTokens: 20_000 }, DEFAULT_PRICES), "0.0485");
  assert.equal(estimateCost("openai", "unknown", { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, prices), null);
  assert.equal(estimateCost("ollama", "qwen", { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, prices), "0");
  const base = { traceId: "t", workload: "extraction", provider: "p", model: "m", servedModel: "m", dataBoundary: "local", promptVersion: null, attempts: 1, outcome: "ok", latencyMs: 5, usage: null, fallbackFrom: null } as const;
  assert.equal(summarizeCalls([{ ...base, costUsd: "0.1" }, { ...base, costUsd: "0.0144" }]).costUsd, "0.1144");
  assert.equal(summarizeCalls([{ ...base, costUsd: "0.1" }, { ...base, costUsd: null }]).costUsd, null, "one unknown price makes the total unknown");
});

// --- Configuration ---

test("workload configuration: legacy variables, explicit models, capabilities", () => {
  assert.deepEqual(workloadSpec("extraction", { EXTRACTION_PROVIDER: "ollama", OLLAMA_MODEL: "local-1" }), { provider: "ollama", model: "local-1" });
  assert.equal(workloadSpec("matching", {}), null);
  assert.throws(() => workloadSpec("extraction", { AI_EXTRACTION_PROVIDER: "openai" }), { code: "config" }, "commercial models are never defaulted");
  assert.throws(() => workloadSpec("extraction", { AI_EXTRACTION_PROVIDER: "cohere", AI_EXTRACTION_MODEL: "x" }), { code: "config" });
  assert.throws(() => workloadFromEnv("embeddings", { AI_EMBEDDINGS_PROVIDER: "anthropic", AI_EMBEDDINGS_MODEL: "x" }), { code: "unsupported" }, "no emulated embeddings");
  assert.ok(workloadFromEnv("embeddings", { AI_EMBEDDINGS_PROVIDER: "openai", AI_EMBEDDINGS_MODEL: "e" }));
  assert.throws(() => createModelClient(workloadFromEnv("embeddings", { AI_EMBEDDINGS_PROVIDER: "ollama", AI_EMBEDDINGS_MODEL: "e" })!), { code: "unsupported" });
  assert.throws(() => workloadFromEnv("extraction", { AI_EXTRACTION_PROVIDER: "ollama", AI_EXTRACTION_EFFORT: "high" }), { code: "unsupported" });
  assert.throws(() => workloadFromEnv("extraction", { AI_EXTRACTION_PROVIDER: "ollama", AI_EXTRACTION_TIMEOUT_MS: "0" }), { code: "config" });
  const remote = workloadFromEnv("extraction", { AI_EXTRACTION_PROVIDER: "ollama", OLLAMA_URL: "http://gpu.internal:11434" })!;
  assert.equal(remote.primary.dataBoundary, "external");
});

test("a fallback to another external provider needs explicit authorization", () => {
  const env = { AI_EXTRACTION_PROVIDER: "ollama", AI_EXTRACTION_MODEL: "local", AI_EXTRACTION_FALLBACK: "openai:gpt-x", OPENAI_API_KEY: "sk-secret-value" };
  assert.throws(() => workloadFromEnv("extraction", env), { code: "config" });
  const allowed = workloadFromEnv("extraction", { ...env, AI_ALLOW_EXTERNAL_FALLBACK: "true" })!;
  assert.deepEqual(describeWorkload(allowed).fallbacks, ["openai:gpt-x"]);
  assert.ok(!JSON.stringify(describeWorkload(allowed)).includes("sk-secret-value"), "credentials are never described");
  assert.ok(workloadFromEnv("extraction", { AI_EXTRACTION_PROVIDER: "openai", AI_EXTRACTION_MODEL: "a", AI_EXTRACTION_FALLBACK: "openai:b" }), "same provider, other model");
  assert.throws(() => workloadFromEnv("extraction", { ...env, AI_EXTRACTION_FALLBACK: "openai" }), { code: "config" });
});

// --- Pipeline integration ---

const nullOffer = JSON.stringify({ supplier_name: null, offer_date: null, valid_until: null, currency: null, prices_vat: null, payment_terms: null, delivery_terms: null });

test("a recognized table needs one model call (offer header); telemetry is recorded per call", async () => {
  const bytes = readFileSync("eval/fixtures/elmat-katalog.csv");
  const client = createModelClient(config(mockAdapter((req) => ("items" in (req.schema as unknown as { shape: object }).shape ? '{"items":[]}' : nullOffer))), noSleep);
  const table = await processDocument({ bytes, format: "csv", provider: client, traceId: "job-1" });
  assert.equal(table.diagnostics.itemsMethod, "table");
  assert.equal(table.items.length, 7);
  assert.equal(table.diagnostics.aiCalls.length, 1);
  assert.equal(table.diagnostics.aiCalls[0].traceId, "job-1");
  assert.equal(table.diagnostics.ai.calls, 1);

  const model = await processDocument({ bytes, format: "csv", provider: client, tableMapping: false });
  assert.equal(model.diagnostics.itemsMethod, "model");
  assert.equal(model.diagnostics.tableMapper, null);
  assert.equal(model.diagnostics.aiCalls.length, 1 + model.diagnostics.chunks);
});
