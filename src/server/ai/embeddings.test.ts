import assert from "node:assert/strict";
import test from "node:test";
import type { AiCallRecord } from "./client.ts";
import { ProviderError, type Fetch } from "./core.ts";
import { createEmbedder, embedderFromEnv, mockEmbeddings, ollamaEmbeddings } from "./embeddings.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noSleep = { sleep: async () => {}, baseDelayMs: 1 };
const policy = { timeoutMs: 1000, maxAttempts: 2 };

test("ollama embeddings are batched, retried, validated and recorded", async () => {
  const requests: { input: string[]; dimensions: number }[] = [];
  let failures = 1;
  const fetchImpl: Fetch = async (_url, init) => {
    const body = JSON.parse(String(init!.body));
    requests.push(body);
    if (failures-- > 0) return json({ error: "loading" }, 503);
    return json({ model: "qwen3-embedding:0.6b", embeddings: body.input.map((_: string, i: number) => [i, 1, 0]), prompt_eval_count: 5 });
  };
  const embedder = createEmbedder(ollamaEmbeddings({ model: "qwen3-embedding:0.6b", dimensions: 3, fetch: fetchImpl, maxBatch: 2 }), policy, { ...noSleep, version: "d1" });
  assert.equal(embedder.key, "ollama:qwen3-embedding:0.6b:3:d1");
  const calls: AiCallRecord[] = [];
  const vectors = await embedder.embed(["a", "b", "c"], { calls });
  assert.deepEqual(vectors, [[0, 1, 0], [1, 1, 0], [0, 1, 0]]);
  assert.deepEqual(requests.map((r) => r.input), [["a", "b"], ["a", "b"], ["c"]], "first batch retried after 503, then the second batch");
  assert.equal(requests[0].dimensions, 3);
  assert.deepEqual(calls.map((c) => [c.workload, c.attempts, c.outcome, c.costUsd]), [["embeddings", 2, "ok", "0"], ["embeddings", 1, "ok", "0"]]);
});

test("a model returning another dimension is a configuration error, not silently stored", async () => {
  const fetchImpl: Fetch = async () => json({ model: "m", embeddings: [[1, 2]] });
  const embedder = createEmbedder(ollamaEmbeddings({ model: "m", dimensions: 3, fetch: fetchImpl }), policy, noSleep);
  await assert.rejects(embedder.embed(["x"]), (e: unknown) => e instanceof ProviderError && e.code === "config");
  const short: Fetch = async () => json({ model: "m", embeddings: [] });
  await assert.rejects(createEmbedder(ollamaEmbeddings({ model: "m", dimensions: 3, fetch: short }), policy, noSleep).embed(["x"]), /0 vectors for 1/);
});

test("cancellation stops embedding without retries", async () => {
  const controller = new AbortController();
  let calls = 0;
  const fetchImpl: Fetch = (_url, init) => new Promise((_, reject) => { calls++; init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)); });
  const pending = createEmbedder(ollamaEmbeddings({ model: "m", dimensions: 3, fetch: fetchImpl }), policy, noSleep).embed(["x"], { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending);
  assert.equal(calls, 1);
});

test("embedding configuration is explicit and never falls back to another vector space", () => {
  assert.equal(embedderFromEnv({}), null, "unset: semantic channel off");
  assert.throws(() => embedderFromEnv({ AI_EMBEDDINGS_PROVIDER: "anthropic" }), /does not offer embeddings/);
  assert.throws(() => embedderFromEnv({ AI_EMBEDDINGS_PROVIDER: "ollama", AI_EMBEDDINGS_DIMENSIONS: "8" }), /AI_EMBEDDINGS_MODEL/);
  assert.throws(() => embedderFromEnv({ AI_EMBEDDINGS_PROVIDER: "ollama", AI_EMBEDDINGS_MODEL: "m" }), /DIMENSIONS/);
  assert.throws(() => embedderFromEnv({ AI_EMBEDDINGS_PROVIDER: "ollama", AI_EMBEDDINGS_MODEL: "m", AI_EMBEDDINGS_DIMENSIONS: "8", AI_EMBEDDINGS_FALLBACK: "openai" }), /not comparable/);
  assert.equal(embedderFromEnv({ AI_EMBEDDINGS_PROVIDER: "mock", AI_EMBEDDINGS_MODEL: "x", AI_EMBEDDINGS_DIMENSIONS: "8" })!.key, "mock:hash-bow:8");
});

test("the mock embedder is deterministic, normalized and diacritic-insensitive", async () => {
  const [a, b] = (await mockEmbeddings(32).embed(["Jistič B16", "jistic b16"], new AbortController().signal)).vectors;
  assert.deepEqual(a, b);
  assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-9);
});
