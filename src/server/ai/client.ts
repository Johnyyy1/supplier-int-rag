import { randomUUID } from "node:crypto";
import { add as addDecimal } from "../pipeline/numbers.ts";
import { ProviderError, type ErrorCode, type GenerateRequest, type ModelProvider, type Usage, type Workload } from "./core.ts";
import { DEFAULT_PRICES, estimateCost, type Price } from "./pricing.ts";

export interface WorkloadConfig {
  workload: Workload;
  primary: ModelProvider;
  /** Tried in order, only after the primary exhausted its retries on a retryable failure. Never on refusal, truncation, auth or bad requests. */
  fallbacks: ModelProvider[];
  timeoutMs: number;
  maxAttempts: number;
  effort?: string;
}

/**
 * One record per provider used for a request. Ids, codes, counts, timings and
 * cost only: never prompt or document text, so it is safe to log and store.
 */
export interface AiCallRecord {
  traceId: string;
  workload: Workload;
  provider: string;
  model: string;
  servedModel: string | null;
  dataBoundary: "local" | "external";
  promptVersion: string | null;
  attempts: number;
  outcome: "ok" | ErrorCode;
  latencyMs: number;
  usage: Usage | null;
  /** Estimated USD, null when the price is not known. */
  costUsd: string | null;
  fallbackFrom: string | null;
}

export interface ClientRequest<T> extends GenerateRequest<T> {
  promptVersion?: string;
  traceId?: string;
  /** Receives one AiCallRecord per provider attempted. */
  calls?: AiCallRecord[];
}

/** The seam the pipeline depends on. Test stubs only need name, model and generate. */
export interface ModelClient {
  name: string;
  model: string;
  generate<T>(request: ClientRequest<T>): Promise<T>;
}

export interface ClientDeps {
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  prices?: Record<string, Price>;
  baseDelayMs?: number;
  /** Retry-After longer than this is not waited out in-process; the job queue reschedules instead. */
  maxDelayMs?: number;
}

const abortableSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export function createModelClient(config: WorkloadConfig, deps: ClientDeps = {}): ModelClient {
  if (config.workload === "embeddings") throw new ProviderError("The embedding client is part of Milestone 3; only generative workloads have a client.", "unsupported");
  const sleep = deps.sleep ?? abortableSleep;
  const prices = deps.prices ?? DEFAULT_PRICES;
  const baseDelayMs = deps.baseDelayMs ?? 1000;
  const maxDelayMs = deps.maxDelayMs ?? 60_000;

  async function attemptAll<T>(provider: ModelProvider, request: ClientRequest<T>, record: AiCallRecord): Promise<T> {
    let lastError: ProviderError | undefined;
    for (let attempt = 1; attempt <= config.maxAttempts; attempt++) {
      record.attempts = attempt;
      const timeout = AbortSignal.timeout(config.timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      try {
        const result = await provider.call({ ...request, signal });
        record.outcome = "ok";
        record.servedModel = result.servedModel;
        record.usage = result.usage;
        record.costUsd = estimateCost(provider.name, provider.model, result.usage, prices);
        return result.output;
      } catch (error) {
        if (request.signal?.aborted) throw new ProviderError("Request cancelled", "cancelled", { provider: provider.name });
        if (timeout.aborted) lastError = new ProviderError(`${provider.name} timed out after ${config.timeoutMs} ms`, "timeout", { provider: provider.name });
        else if (error instanceof ProviderError) lastError = error;
        else throw error; // programming errors are not provider failures and must not be retried away
        record.outcome = lastError.code;
        if (!lastError.retryable || attempt === config.maxAttempts) break;
        if ((lastError.retryAfterMs ?? 0) > maxDelayMs) break;
        // Exponential backoff with full jitter, or the provider's Retry-After when it sent one.
        const delay = lastError.retryAfterMs ?? Math.round(Math.random() * Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)));
        try {
          await sleep(delay, request.signal);
        } catch {
          throw new ProviderError("Request cancelled", "cancelled", { provider: provider.name });
        }
      }
    }
    throw lastError!;
  }

  return {
    name: config.primary.name,
    model: config.primary.model,
    async generate<T>(request: ClientRequest<T>): Promise<T> {
      const traceId = request.traceId ?? randomUUID();
      const chain = [config.primary, ...config.fallbacks];
      let lastError: unknown;
      for (const [index, provider] of chain.entries()) {
        const record: AiCallRecord = {
          traceId,
          workload: config.workload,
          provider: provider.name,
          model: provider.model,
          servedModel: null,
          dataBoundary: provider.dataBoundary,
          promptVersion: request.promptVersion ?? null,
          attempts: 0,
          outcome: "unavailable",
          latencyMs: 0,
          usage: null,
          costUsd: null,
          fallbackFrom: index ? `${chain[index - 1].name}:${chain[index - 1].model}` : null,
        };
        const started = performance.now();
        try {
          return await attemptAll(provider, request, record);
        } catch (error) {
          lastError = error;
          if (error instanceof ProviderError) record.outcome = error.code;
          if (!(error instanceof ProviderError) || !error.retryable) throw error;
        } finally {
          record.latencyMs = Math.round(performance.now() - started);
          request.calls?.push(record);
        }
      }
      throw lastError;
    },
  };
}

/** Totals for run diagnostics and benchmarks. Cost is null if any call's price is unknown. */
export function summarizeCalls(calls: AiCallRecord[]) {
  const sum = (pick: (u: Usage) => number) => calls.reduce((total, call) => total + (call.usage ? pick(call.usage) : 0), 0);
  const costs = calls.map((call) => call.costUsd);
  return {
    calls: calls.length,
    attempts: calls.reduce((total, call) => total + call.attempts, 0),
    inputTokens: sum((u) => u.inputTokens),
    cachedInputTokens: sum((u) => u.cachedInputTokens),
    outputTokens: sum((u) => u.outputTokens),
    latencyMs: calls.reduce((total, call) => total + call.latencyMs, 0),
    costUsd: costs.some((cost) => cost === null) ? null : costs.reduce<string>((total, cost) => addDecimal(total, cost!), "0"),
  };
}
