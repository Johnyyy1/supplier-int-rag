import { z } from "zod";

/**
 * Provider-neutral model access. Adapters translate one structured-generation
 * request into one provider call and normalize the answer, usage and errors.
 * Retries, timeouts, fallback and telemetry live in client.ts, never here.
 */

export type ProviderName = "ollama" | "openai" | "anthropic" | "gemini" | "mock";
export type Workload = "extraction" | "commercial_terms" | "matching" | "embeddings" | "reranking" | "copilot";

/** What the provider's API natively offers. Nothing here is emulated. */
export interface Capabilities {
  structuredOutput: boolean;
  embeddings: boolean;
  reasoningEffort: boolean;
  /** Native function/tool calling in a multi-turn conversation. */
  toolCalling: boolean;
  /** The API can force a tool call (or a specific tool). Without it the orchestrator can only instruct. */
  forcedToolChoice: boolean;
  /** Token streaming is not wired for any adapter: answers are verified before display (docs/copilot.md). */
  tokenStreaming: false;
}

export interface GenerateRequest<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  signal?: AbortSignal;
}

/** A tool the model may call. `parameters` is JSON Schema (zod's input view). */
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
/** `arguments` is the parsed JSON object, or `undefined` when the provider returned unparseable arguments. */
export interface ToolCall { id: string; name: string; arguments: unknown }
/**
 * Provider-neutral conversation. `raw` keeps the provider's own assistant
 * output (OpenAI items, Anthropic blocks, Gemini parts with thought signatures)
 * so the same adapter can replay it exactly; other adapters ignore it.
 */
export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[]; provider?: ProviderName; raw?: unknown }
  | { role: "tool"; callId: string; name: string; content: string };
export type ToolChoice = "auto" | "required" | { name: string };
export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  toolChoice: ToolChoice;
  maxOutputTokens: number;
  signal?: AbortSignal;
}
export interface ChatTurn {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage | null;
  servedModel: string;
  raw?: unknown;
}

/** Token counts as billed: `inputTokens` excludes cached input, `outputTokens` includes reasoning. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens?: number;
}

export interface ProviderResult<T> {
  output: T;
  usage: Usage | null;
  /** The model that actually answered, as reported by the provider (may differ after a server-side fallback). */
  servedModel: string;
}

export interface ModelProvider {
  name: ProviderName;
  model: string;
  capabilities: Capabilities;
  /** `local` = inference on this machine; `external` = document text leaves it. */
  dataBoundary: "local" | "external";
  call<T>(request: GenerateRequest<T>): Promise<ProviderResult<T>>;
  /** One conversational turn with native tool calling. Present only when `capabilities.toolCalling`. */
  chat?(request: ChatRequest): Promise<ChatTurn>;
}

export type ErrorCode =
  | "timeout"
  | "cancelled"
  | "rate_limited"
  | "unavailable"
  | "invalid_output"
  | "truncated"
  | "refused"
  | "auth"
  | "bad_request"
  | "unsupported"
  | "config";

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(["timeout", "rate_limited", "unavailable", "invalid_output"]);

/**
 * Every provider failure is one of these codes. `retryable` failures may be
 * retried (and, when configured, sent to a fallback). The name is kept from
 * Milestone 1 so the worker and job queue keep working unchanged.
 */
export class ProviderError extends Error {
  code: ErrorCode;
  retryable: boolean;
  retryAfterMs?: number;
  provider?: string;
  constructor(message: string, retryableOrCode: boolean | ErrorCode, extra: { retryAfterMs?: number; provider?: string } = {}) {
    super(message);
    this.code = typeof retryableOrCode === "string" ? retryableOrCode : retryableOrCode ? "unavailable" : "bad_request";
    this.retryable = RETRYABLE.has(this.code);
    Object.assign(this, extra);
  }
}

/** Seconds or an HTTP date, as sent in `Retry-After`. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  if (/^\d+(\.\d+)?$/.test(value.trim())) return Math.round(Number(value) * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

export function httpError(provider: string, status: number, headers?: Headers | null): ProviderError {
  const retryAfterMs = parseRetryAfter(headers?.get("retry-after"));
  const message = `${provider} HTTP ${status}`;
  if (status === 429) return new ProviderError(message, "rate_limited", { retryAfterMs, provider });
  if (status === 401 || status === 403) return new ProviderError(`${provider} credentials rejected`, "auth", { provider });
  if (status === 408) return new ProviderError(message, "timeout", { provider });
  if (status >= 500) return new ProviderError(message, "unavailable", { retryAfterMs, provider });
  return new ProviderError(message, "bad_request", { provider });
}

export type Fetch = typeof fetch;

/** POST JSON and return the parsed body. Aborts propagate untouched so the client can tell timeout from cancel. */
export async function postJson(fetchImpl: Fetch, provider: string, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ProviderError(`${provider} unreachable: ${(error as Error).message}`, "unavailable", { provider });
  }
  if (!response.ok) throw httpError(provider, response.status, response.headers);
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new ProviderError(`${provider} returned a non-JSON body`, "unavailable", { provider });
  }
}

/** Runtime validation of model output, whatever the provider promised. */
export function validateOutput<T>(schema: z.ZodType<T>, text: string | undefined | null, provider: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text ?? "");
  } catch {
    throw new ProviderError(`${provider} returned invalid JSON`, "invalid_output", { provider });
  }
  const result = schema.safeParse(json);
  if (!result.success) throw new ProviderError(`${provider} output failed schema validation: ${result.error.issues[0]?.message}`, "invalid_output", { provider });
  return result.data;
}

/** JSON Schema for a provider's structured-output parameter. */
export function jsonSchema(schema: z.ZodType, io: "input" | "output" = "output"): Record<string, unknown> {
  const result = z.toJSONSchema(schema, { io }) as Record<string, unknown>;
  delete result.$schema;
  return result;
}
