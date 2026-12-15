import { createModelClient, type ModelClient, type WorkloadConfig } from "./client.ts";
import { ProviderError, type Fetch, type ModelProvider, type ProviderName, type Workload } from "./core.ts";
import { pricesFromEnv } from "./pricing.ts";
import { anthropicAdapter, geminiAdapter, ollamaAdapter, openaiAdapter } from "./providers.ts";

/**
 * Per-workload model configuration from the environment:
 *
 *   AI_<WORKLOAD>_PROVIDER     ollama | openai | anthropic | gemini
 *   AI_<WORKLOAD>_MODEL        required for commercial providers; chosen by benchmark, never defaulted
 *   AI_<WORKLOAD>_FALLBACK     optional "provider:model,provider:model"
 *   AI_<WORKLOAD>_TIMEOUT_MS   per attempt (default 180000)
 *   AI_<WORKLOAD>_MAX_ATTEMPTS per provider (default 3)
 *   AI_<WORKLOAD>_EFFORT       provider reasoning effort, where the API has one
 *
 * WORKLOAD is EXTRACTION, COMMERCIAL_TERMS, MATCHING, EMBEDDINGS, RERANKING or COPILOT.
 * Credentials: OPENAI_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY (or the SDK's
 * own credential chain). They are read here and never logged or stored.
 * A fallback to a different provider outside this machine requires
 * AI_ALLOW_EXTERNAL_FALLBACK=true: document text must not reach a new
 * recipient because something failed.
 */

type Env = Record<string, string | undefined>;

const PROVIDERS: ProviderName[] = ["ollama", "openai", "anthropic", "gemini"];

export interface ProviderSpec {
  provider: ProviderName;
  model: string;
}

function adapter(spec: ProviderSpec, env: Env, effort: string | undefined, fetchImpl?: Fetch): ModelProvider {
  const common = { model: spec.model, effort, fetch: fetchImpl };
  switch (spec.provider) {
    case "ollama":
      return ollamaAdapter({ ...common, baseUrl: env.OLLAMA_URL });
    case "openai":
      return openaiAdapter({ ...common, apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL });
    case "gemini":
      return geminiAdapter({ ...common, apiKey: env.GEMINI_API_KEY, baseUrl: env.GEMINI_BASE_URL });
    case "anthropic":
      return anthropicAdapter({ ...common, apiKey: env.ANTHROPIC_API_KEY, anthropicRefusalFallback: env.AI_ANTHROPIC_REFUSAL_FALLBACK === "true" });
    default:
      throw new ProviderError(`Unknown AI provider "${spec.provider}"`, "config");
  }
}

function parseSpec(value: string, label: string): ProviderSpec {
  const separator = value.indexOf(":");
  const provider = value.slice(0, separator).trim() as ProviderName;
  const model = value.slice(separator + 1).trim();
  if (separator < 1 || !PROVIDERS.includes(provider) || !model) throw new ProviderError(`${label} must be "provider:model", got "${value}"`, "config");
  return { provider, model };
}

const positive = (value: string | undefined, fallback: number, label: string) => {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new ProviderError(`${label} must be a positive integer`, "config");
  return number;
};

/** The configured primary provider for a workload, or null when the workload is not configured. */
export function workloadSpec(workload: Workload, env: Env = process.env): ProviderSpec | null {
  const key = `AI_${workload.toUpperCase()}`;
  // Milestone 1 variables keep working for extraction.
  const legacy = workload === "extraction";
  const provider = (env[`${key}_PROVIDER`] ?? (legacy ? env.EXTRACTION_PROVIDER : undefined)) as ProviderName | undefined;
  if (!provider) return null;
  if (!PROVIDERS.includes(provider)) throw new ProviderError(`${key}_PROVIDER must be one of ${PROVIDERS.join(", ")}`, "config");
  const legacyModel = legacy ? (provider === "ollama" ? env.OLLAMA_MODEL : provider === "anthropic" ? env.ANTHROPIC_MODEL : undefined) : undefined;
  // shortcut: a development default only for local Ollama; commercial models must be named explicitly after benchmarking.
  const model = env[`${key}_MODEL`] ?? legacyModel ?? (provider === "ollama" ? "qwen3.5:9b" : undefined);
  if (!model) throw new ProviderError(`Set ${key}_MODEL. Production models are selected by benchmark (docs/evaluation-strategy.md), not defaulted.`, "config");
  return { provider, model };
}

export function workloadFromEnv(workload: Workload, env: Env = process.env, fetchImpl?: Fetch): WorkloadConfig | null {
  const spec = workloadSpec(workload, env);
  if (!spec) return null;
  const key = `AI_${workload.toUpperCase()}`;
  const effort = env[`${key}_EFFORT`];
  const primary = adapter(spec, env, effort, fetchImpl);
  const fallbacks = (env[`${key}_FALLBACK`] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => adapter(parseSpec(value, `${key}_FALLBACK`), env, effort, fetchImpl));

  for (const provider of [primary, ...fallbacks]) {
    const needed = workload === "embeddings" ? "embeddings" : "structuredOutput";
    if (!provider.capabilities[needed]) throw new ProviderError(`${provider.name} does not offer ${needed}, required by the ${workload} workload`, "unsupported");
    if (effort && !provider.capabilities.reasoningEffort) throw new ProviderError(`${key}_EFFORT is set, but ${provider.name} has no reasoning-effort setting`, "unsupported");
  }
  const external = fallbacks.filter((f) => f.dataBoundary === "external" && f.name !== primary.name);
  if (external.length && env.AI_ALLOW_EXTERNAL_FALLBACK !== "true")
    throw new ProviderError(`${key}_FALLBACK sends documents to ${external.map((f) => f.name).join(", ")}; set AI_ALLOW_EXTERNAL_FALLBACK=true to authorize that`, "config");

  return {
    workload,
    primary,
    fallbacks,
    timeoutMs: positive(env[`${key}_TIMEOUT_MS`], 180_000, `${key}_TIMEOUT_MS`),
    maxAttempts: positive(env[`${key}_MAX_ATTEMPTS`], 3, `${key}_MAX_ATTEMPTS`),
    effort,
  };
}

/** Safe-to-log description of a workload's configuration (no credentials). */
export function describeWorkload(config: WorkloadConfig) {
  return {
    workload: config.workload,
    provider: config.primary.name,
    model: config.primary.model,
    dataBoundary: config.primary.dataBoundary,
    fallbacks: config.fallbacks.map((f) => `${f.name}:${f.model}`),
    timeoutMs: config.timeoutMs,
    maxAttempts: config.maxAttempts,
    effort: config.effort ?? null,
  };
}

/** The document-extraction client, or null when extraction is not configured. */
export function extractionClientFromEnv(env: Env = process.env): ModelClient | null {
  const config = workloadFromEnv("extraction", env);
  return config && createModelClient(config, { prices: pricesFromEnv(env) });
}

/** Model fallback for commercial-terms clauses the rules cannot structure (opt-in), or null when not configured. */
export function commercialTermsClientFromEnv(env: Env = process.env): ModelClient | null {
  const config = workloadFromEnv("commercial_terms", env);
  return config && createModelClient(config, { prices: pricesFromEnv(env) });
}
