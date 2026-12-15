import Anthropic from "@anthropic-ai/sdk";
import {
  httpError,
  jsonSchema,
  postJson,
  ProviderError,
  validateOutput,
  type Capabilities,
  type ChatRequest,
  type ChatTurn,
  type Fetch,
  type GenerateRequest,
  type ModelProvider,
  type ProviderResult,
} from "./core.ts";
import { anthropicChat, geminiChat, ollamaChat, openaiChat } from "./chat.ts";

/**
 * One adapter per provider API. Each sends exactly one request per call and
 * maps the answer to ProviderResult or a ProviderError code. Max output is
 * fixed per call; the client decides retries and fallbacks.
 */

export interface AdapterOptions {
  model: string;
  baseUrl?: string;
  apiKey?: string;
  /** Provider reasoning-effort setting, passed through only where the API has one. */
  effort?: string;
  fetch?: Fetch;
  /** Anthropic only: let Anthropic re-run a refused request on another Claude model (server-side fallback). */
  anthropicRefusalFallback?: boolean;
}

const MAX_OUTPUT_TOKENS = 16000;

export const isLoopback = (url: string) => {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "::1" || host === "[::1]" || /^127\./.test(host);
};

/** Ollama (local development and tests). Output is constrained by JSON schema and validated again. */
export function ollamaAdapter(options: AdapterOptions): ModelProvider {
  const baseUrl = options.baseUrl ?? "http://127.0.0.1:11434";
  const fetchImpl = options.fetch ?? fetch;
  return {
    name: "ollama",
    model: options.model,
    // Tool calling depends on the pulled model's template; ollama has no tool_choice.
    capabilities: { structuredOutput: true, embeddings: true, reasoningEffort: false, toolCalling: true, forcedToolChoice: false, tokenStreaming: false },
    dataBoundary: isLoopback(baseUrl) ? "local" : "external",
    chat: ollamaChat({ model: options.model, baseUrl, fetch: fetchImpl }),
    async call({ system, prompt, schema, signal }) {
      const body = (await postJson(fetchImpl, "ollama", `${baseUrl}/api/chat`, {}, {
        model: options.model,
        stream: false,
        think: false,
        format: jsonSchema(schema),
        options: { temperature: 0 },
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
      }, signal)) as { model?: string; message?: { content?: string }; done_reason?: string; prompt_eval_count?: number; eval_count?: number };
      if (body.done_reason === "length") throw new ProviderError("ollama output truncated (context or token limit)", "truncated", { provider: "ollama" });
      return {
        output: validateOutput(schema, body.message?.content, "ollama"),
        usage: body.prompt_eval_count === undefined ? null : { inputTokens: body.prompt_eval_count, outputTokens: body.eval_count ?? 0, cachedInputTokens: 0 },
        servedModel: body.model ?? options.model,
      };
    },
  };
}

interface OpenAIResponse {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
}

/** OpenAI Responses API with strict JSON-schema structured output. Not stored server-side (`store: false`). */
export function openaiAdapter(options: AdapterOptions): ModelProvider {
  const baseUrl = options.baseUrl ?? "https://api.openai.com/v1";
  const fetchImpl = options.fetch ?? fetch;
  return {
    name: "openai",
    model: options.model,
    capabilities: { structuredOutput: true, embeddings: true, reasoningEffort: true, toolCalling: true, forcedToolChoice: true, tokenStreaming: false },
    dataBoundary: "external",
    chat: openaiChat({ model: options.model, apiKey: options.apiKey, baseUrl, effort: options.effort, fetch: fetchImpl }),
    async call({ system, prompt, schema, signal }) {
      if (!options.apiKey) throw new ProviderError("OPENAI_API_KEY is not set", "config", { provider: "openai" });
      const body = (await postJson(fetchImpl, "openai", `${baseUrl}/responses`, { authorization: `Bearer ${options.apiKey}` }, {
        model: options.model,
        instructions: system,
        input: prompt,
        store: false,
        max_output_tokens: MAX_OUTPUT_TOKENS,
        text: { format: { type: "json_schema", name: "output", schema: jsonSchema(schema), strict: true } },
        ...(options.effort ? { reasoning: { effort: options.effort } } : {}),
      }, signal)) as OpenAIResponse;
      const parts = (body.output ?? []).filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
      if (parts.some((part) => part.type === "refusal")) throw new ProviderError("openai declined to process the document", "refused", { provider: "openai" });
      if (body.status === "incomplete")
        throw new ProviderError(`openai response incomplete (${body.incomplete_details?.reason ?? "unknown"})`, body.incomplete_details?.reason === "content_filter" ? "refused" : "truncated", { provider: "openai" });
      const usage = body.usage;
      const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
      return {
        output: validateOutput(schema, parts.filter((p) => p.type === "output_text").map((p) => p.text).join(""), "openai"),
        usage: usage ? { inputTokens: usage.input_tokens - cached, cachedInputTokens: cached, outputTokens: usage.output_tokens, reasoningTokens: usage.output_tokens_details?.reasoning_tokens } : null,
        servedModel: body.model ?? options.model,
      };
    },
  };
}

interface GeminiResponse {
  modelVersion?: string;
  promptFeedback?: { blockReason?: string };
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
}

const GEMINI_BLOCKED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "LANGUAGE", "IMAGE_SAFETY"]);

/** Gemini generateContent with `responseJsonSchema`. */
export function geminiAdapter(options: AdapterOptions): ModelProvider {
  const baseUrl = options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
  const fetchImpl = options.fetch ?? fetch;
  return {
    name: "gemini",
    model: options.model,
    capabilities: { structuredOutput: true, embeddings: true, reasoningEffort: false, toolCalling: true, forcedToolChoice: true, tokenStreaming: false },
    dataBoundary: "external",
    chat: geminiChat({ model: options.model, apiKey: options.apiKey, baseUrl, fetch: fetchImpl }),
    async call({ system, prompt, schema, signal }) {
      if (!options.apiKey) throw new ProviderError("GEMINI_API_KEY is not set", "config", { provider: "gemini" });
      const body = (await postJson(fetchImpl, "gemini", `${baseUrl}/models/${encodeURIComponent(options.model)}:generateContent`, { "x-goog-api-key": options.apiKey }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: jsonSchema(schema), maxOutputTokens: MAX_OUTPUT_TOKENS },
      }, signal)) as GeminiResponse;
      if (body.promptFeedback?.blockReason) throw new ProviderError(`gemini blocked the prompt (${body.promptFeedback.blockReason})`, "refused", { provider: "gemini" });
      const candidate = body.candidates?.[0];
      if (candidate?.finishReason === "MAX_TOKENS") throw new ProviderError("gemini output truncated (MAX_TOKENS)", "truncated", { provider: "gemini" });
      if (candidate?.finishReason && GEMINI_BLOCKED.has(candidate.finishReason))
        throw new ProviderError(`gemini stopped (${candidate.finishReason})`, "refused", { provider: "gemini" });
      const meta = body.usageMetadata;
      const cached = meta?.cachedContentTokenCount ?? 0;
      return {
        output: validateOutput(schema, (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join(""), "gemini"),
        usage: meta ? { inputTokens: (meta.promptTokenCount ?? 0) - cached, cachedInputTokens: cached, outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0), reasoningTokens: meta.thoughtsTokenCount } : null,
        servedModel: body.modelVersion ?? options.model,
      };
    },
  };
}

/**
 * Claude through the official SDK with structured outputs. SDK retries are
 * off: the shared client retries every provider the same way. Server-side
 * refusal fallback stays within Anthropic and is opt-in; the model that
 * served the answer is reported in `servedModel`.
 */
export function anthropicAdapter(options: AdapterOptions): ModelProvider {
  const client = new Anthropic({ maxRetries: 0, apiKey: options.apiKey, baseURL: options.baseUrl, fetch: options.fetch });
  return {
    name: "anthropic",
    model: options.model,
    capabilities: { structuredOutput: true, embeddings: false, reasoningEffort: true, toolCalling: true, forcedToolChoice: true, tokenStreaming: false },
    dataBoundary: "external",
    chat: anthropicChat(client, options.model),
    async call<T>({ system, prompt, schema, signal }: GenerateRequest<T>): Promise<ProviderResult<T>> {
      let response;
      try {
        // create(), not parse(): stop_reason must be read before the text is parsed, or a
        // truncated answer looks like invalid JSON and would be retried instead of reported.
        response = await client.beta.messages.create(
          {
            model: options.model,
            max_tokens: MAX_OUTPUT_TOKENS,
            ...(options.anthropicRefusalFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
            output_config: {
              format: { type: "json_schema", schema: jsonSchema(schema) },
              ...(options.effort ? { effort: options.effort as "low" | "medium" | "high" | "xhigh" | "max" } : {}),
            },
            system,
            messages: [{ role: "user", content: prompt }],
          },
          { signal },
        );
      } catch (error) {
        if (signal?.aborted || error instanceof Anthropic.APIUserAbortError) throw error;
        if (error instanceof Anthropic.APIConnectionTimeoutError) throw new ProviderError("anthropic request timed out", "timeout", { provider: "anthropic" });
        if (error instanceof Anthropic.APIConnectionError) throw new ProviderError("anthropic unreachable", "unavailable", { provider: "anthropic" });
        if (error instanceof Anthropic.APIError && typeof error.status === "number") throw httpError("anthropic", error.status, error.headers as Headers | undefined);
        throw error;
      }
      if (response.stop_reason === "refusal") throw new ProviderError("anthropic declined to process the document", "refused", { provider: "anthropic" });
      if (response.stop_reason === "max_tokens") throw new ProviderError("anthropic output truncated (max_tokens)", "truncated", { provider: "anthropic" });
      const text = response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      const usage = response.usage;
      return {
        output: validateOutput(schema, text, "anthropic"),
        usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, cachedInputTokens: usage.cache_read_input_tokens ?? 0 },
        servedModel: response.model,
      };
    },
  };
}

/**
 * Deterministic provider for CI and tests. `respond` returns the raw JSON
 * text a model would; it is validated like any real answer.
 */
export function mockAdapter(
  respond: (request: GenerateRequest<unknown>) => string | Promise<string>,
  overrides: Partial<Pick<ModelProvider, "model" | "dataBoundary">> & { capabilities?: Partial<Capabilities>; chat?: (request: ChatRequest) => ChatTurn | Promise<ChatTurn> } = {},
): ModelProvider {
  const chat = overrides.chat;
  return {
    name: "mock",
    model: overrides.model ?? "mock-1",
    capabilities: { structuredOutput: true, embeddings: false, reasoningEffort: false, toolCalling: !!chat, forcedToolChoice: !!chat, tokenStreaming: false, ...overrides.capabilities },
    ...(chat ? {
      async chat(request: ChatRequest) {
        if (request.signal?.aborted) throw request.signal.reason;
        return chat(request);
      },
    } : {}),
    dataBoundary: overrides.dataBoundary ?? "local",
    async call(request) {
      if (request.signal?.aborted) throw request.signal.reason;
      const text = await respond(request as GenerateRequest<unknown>);
      return { output: validateOutput(request.schema, text, "mock"), usage: { inputTokens: request.prompt.length, outputTokens: text.length, cachedInputTokens: 0 }, servedModel: overrides.model ?? "mock-1" };
    },
  };
}
