import { createHash, randomUUID } from "node:crypto";
import { withRetries, type AiCallRecord, type ClientDeps, type RetryPolicy } from "./client.ts";
import { postJson, ProviderError, type Fetch, type ProviderName, type Usage } from "./core.ts";
import { DEFAULT_PRICES, estimateCost, type Price } from "./pricing.ts";
import { isLoopback } from "./providers.ts";

/**
 * Embeddings are configured independently of generative models
 * (AI_EMBEDDINGS_*). Vectors from different models or dimensions live in
 * different spaces, so every vector is tagged with `Embedder.key` and only
 * compared with vectors of the same key. There is deliberately no fallback
 * provider: a fallback would return vectors from another space.
 */

export interface EmbeddingProvider {
  name: ProviderName;
  model: string;
  dimensions: number;
  dataBoundary: "local" | "external";
  /** Inputs per request. */
  maxBatch: number;
  embed(texts: string[], signal: AbortSignal): Promise<{ vectors: number[][]; usage: Usage | null; servedModel: string }>;
}

export interface Embedder {
  /** provider:model:dimensions[:version]. Stored with every vector. */
  key: string;
  provider: ProviderName;
  model: string;
  dimensions: number;
  dataBoundary: "local" | "external";
  embed(texts: string[], options?: { signal?: AbortSignal; traceId?: string; calls?: AiCallRecord[] }): Promise<number[][]>;
}

export function createEmbedder(provider: EmbeddingProvider, policy: RetryPolicy, deps: ClientDeps & { version?: string; prices?: Record<string, Price> } = {}): Embedder {
  const prices = deps.prices ?? DEFAULT_PRICES;
  return {
    key: [provider.name, provider.model, provider.dimensions, deps.version].filter((part) => part !== undefined && part !== "").join(":"),
    provider: provider.name,
    model: provider.model,
    dimensions: provider.dimensions,
    dataBoundary: provider.dataBoundary,
    async embed(texts, options = {}) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += provider.maxBatch) {
        const batch = texts.slice(start, start + provider.maxBatch);
        const record: AiCallRecord = { traceId: options.traceId ?? randomUUID(), workload: "embeddings", provider: provider.name, model: provider.model, servedModel: null, dataBoundary: provider.dataBoundary, promptVersion: null, attempts: 0, outcome: "unavailable", latencyMs: 0, usage: null, costUsd: null, fallbackFrom: null };
        const started = performance.now();
        try {
          const result = await withRetries((signal) => provider.embed(batch, signal), policy, record, provider.name, options.signal, deps);
          if (result.vectors.length !== batch.length) throw new ProviderError(`${provider.name} returned ${result.vectors.length} vectors for ${batch.length} inputs`, "invalid_output", { provider: provider.name });
          for (const vector of result.vectors) {
            if (vector.length !== provider.dimensions) throw new ProviderError(`${provider.name} returned ${vector.length} dimensions, configured ${provider.dimensions}`, "config", { provider: provider.name });
            if (!vector.every(Number.isFinite)) throw new ProviderError(`${provider.name} returned a non-finite vector`, "invalid_output", { provider: provider.name });
          }
          record.servedModel = result.servedModel;
          record.usage = result.usage;
          record.costUsd = estimateCost(provider.name, provider.model, result.usage, prices);
          vectors.push(...result.vectors);
        } catch (error) {
          if (error instanceof ProviderError) record.outcome = error.code;
          throw error;
        } finally {
          record.latencyMs = Math.round(performance.now() - started);
          options.calls?.push(record);
        }
      }
      return vectors;
    },
  };
}

interface AdapterOptions { model: string; dimensions: number; baseUrl?: string; apiKey?: string; fetch?: Fetch; maxBatch?: number }

/** Ollama /api/embed (local development). */
export function ollamaEmbeddings(o: AdapterOptions): EmbeddingProvider {
  const baseUrl = o.baseUrl ?? "http://127.0.0.1:11434";
  return {
    name: "ollama", model: o.model, dimensions: o.dimensions, maxBatch: o.maxBatch ?? 32,
    dataBoundary: isLoopback(baseUrl) ? "local" : "external",
    async embed(texts, signal) {
      const body = (await postJson(o.fetch ?? fetch, "ollama", `${baseUrl}/api/embed`, {}, { model: o.model, input: texts, truncate: true, dimensions: o.dimensions }, signal)) as { model?: string; embeddings?: number[][]; prompt_eval_count?: number };
      if (!Array.isArray(body.embeddings)) throw new ProviderError("ollama returned no embeddings", "invalid_output", { provider: "ollama" });
      return { vectors: body.embeddings, usage: body.prompt_eval_count === undefined ? null : { inputTokens: body.prompt_eval_count, outputTokens: 0, cachedInputTokens: 0 }, servedModel: body.model ?? o.model };
    },
  };
}

/** OpenAI /v1/embeddings. Unverified against the live API (no paid call made). */
export function openaiEmbeddings(o: AdapterOptions): EmbeddingProvider {
  const baseUrl = o.baseUrl ?? "https://api.openai.com/v1";
  return {
    name: "openai", model: o.model, dimensions: o.dimensions, maxBatch: o.maxBatch ?? 256, dataBoundary: "external",
    async embed(texts, signal) {
      if (!o.apiKey) throw new ProviderError("OPENAI_API_KEY is not set", "config", { provider: "openai" });
      const body = (await postJson(o.fetch ?? fetch, "openai", `${baseUrl}/embeddings`, { authorization: `Bearer ${o.apiKey}` }, { model: o.model, input: texts, dimensions: o.dimensions, encoding_format: "float" }, signal)) as { model?: string; data?: { index: number; embedding: number[] }[]; usage?: { prompt_tokens?: number } };
      if (!Array.isArray(body.data)) throw new ProviderError("openai returned no embeddings", "invalid_output", { provider: "openai" });
      return { vectors: [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding), usage: body.usage?.prompt_tokens === undefined ? null : { inputTokens: body.usage.prompt_tokens, outputTokens: 0, cachedInputTokens: 0 }, servedModel: body.model ?? o.model };
    },
  };
}

/** Gemini batchEmbedContents. Unverified against the live API (no paid call made). */
export function geminiEmbeddings(o: AdapterOptions): EmbeddingProvider {
  const baseUrl = o.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
  return {
    name: "gemini", model: o.model, dimensions: o.dimensions, maxBatch: o.maxBatch ?? 100, dataBoundary: "external",
    async embed(texts, signal) {
      if (!o.apiKey) throw new ProviderError("GEMINI_API_KEY is not set", "config", { provider: "gemini" });
      const body = (await postJson(o.fetch ?? fetch, "gemini", `${baseUrl}/models/${encodeURIComponent(o.model)}:batchEmbedContents`, { "x-goog-api-key": o.apiKey }, {
        requests: texts.map((text) => ({ model: `models/${o.model}`, content: { parts: [{ text }] }, outputDimensionality: o.dimensions, taskType: "SEMANTIC_SIMILARITY" })),
      }, signal)) as { embeddings?: { values: number[] }[] };
      if (!Array.isArray(body.embeddings)) throw new ProviderError("gemini returned no embeddings", "invalid_output", { provider: "gemini" });
      return { vectors: body.embeddings.map((e) => e.values), usage: null, servedModel: o.model };
    },
  };
}

/**
 * Deterministic test double: feature-hashed bag of words, L2-normalized. It
 * reflects shared words only, so it is NOT a semantic model and must never be
 * reported as one in an evaluation.
 */
export function mockEmbeddings(dimensions = 64): EmbeddingProvider {
  return {
    name: "mock", model: "hash-bow", dimensions, maxBatch: 16, dataBoundary: "local",
    async embed(texts) {
      const vectors = texts.map((text) => {
        const v = new Array<number>(dimensions).fill(0);
        for (const token of text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
          const h = createHash("sha256").update(token).digest();
          v[h.readUInt32BE(0) % dimensions] += h[4] & 1 ? 1 : -1;
        }
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
      return { vectors, usage: null, servedModel: "hash-bow" };
    },
  };
}

type Env = Record<string, string | undefined>;
const positive = (value: string | undefined, fallback: number | undefined, label: string) => {
  if (value === undefined && fallback !== undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new ProviderError(`${label} must be a positive integer`, "config");
  return n;
};

/**
 * AI_EMBEDDINGS_PROVIDER   ollama | openai | gemini | mock   (Anthropic has no embeddings API)
 * AI_EMBEDDINGS_MODEL      required, never defaulted
 * AI_EMBEDDINGS_DIMENSIONS required; vectors of another size are rejected
 * AI_EMBEDDINGS_VERSION    optional tag appended to the model key (e.g. a model digest) to force re-indexing
 * AI_EMBEDDINGS_TIMEOUT_MS, AI_EMBEDDINGS_MAX_ATTEMPTS, AI_EMBEDDINGS_BATCH
 * Returns null when embeddings are not configured: the semantic channel is then off.
 */
export function embedderFromEnv(env: Env = process.env, fetchImpl?: Fetch, deps: ClientDeps = {}): Embedder | null {
  const provider = env.AI_EMBEDDINGS_PROVIDER;
  if (!provider) return null;
  if (env.AI_EMBEDDINGS_FALLBACK) throw new ProviderError("AI_EMBEDDINGS_FALLBACK is not supported: another model's vectors are not comparable", "config");
  if (provider === "anthropic") throw new ProviderError("anthropic does not offer embeddings, required by the embeddings workload", "unsupported");
  const model = env.AI_EMBEDDINGS_MODEL;
  if (!model) throw new ProviderError("Set AI_EMBEDDINGS_MODEL. Embedding models are chosen by retrieval evaluation, not defaulted.", "config");
  const dimensions = positive(env.AI_EMBEDDINGS_DIMENSIONS, undefined, "AI_EMBEDDINGS_DIMENSIONS");
  const maxBatch = env.AI_EMBEDDINGS_BATCH ? positive(env.AI_EMBEDDINGS_BATCH, undefined, "AI_EMBEDDINGS_BATCH") : undefined;
  const common = { model, dimensions, fetch: fetchImpl, maxBatch };
  const adapter =
    provider === "ollama" ? ollamaEmbeddings({ ...common, baseUrl: env.OLLAMA_URL }) :
    provider === "openai" ? openaiEmbeddings({ ...common, apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL }) :
    provider === "gemini" ? geminiEmbeddings({ ...common, apiKey: env.GEMINI_API_KEY, baseUrl: env.GEMINI_BASE_URL }) :
    provider === "mock" ? mockEmbeddings(dimensions) : null;
  if (!adapter) throw new ProviderError(`AI_EMBEDDINGS_PROVIDER must be ollama, openai, gemini or mock, got "${provider}"`, "config");
  return createEmbedder(adapter, {
    timeoutMs: positive(env.AI_EMBEDDINGS_TIMEOUT_MS, 60_000, "AI_EMBEDDINGS_TIMEOUT_MS"),
    maxAttempts: positive(env.AI_EMBEDDINGS_MAX_ATTEMPTS, 3, "AI_EMBEDDINGS_MAX_ATTEMPTS"),
  }, { ...deps, version: env.AI_EMBEDDINGS_VERSION });
}
