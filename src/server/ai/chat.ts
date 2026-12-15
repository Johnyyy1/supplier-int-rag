import Anthropic from "@anthropic-ai/sdk";
import { httpError, postJson, ProviderError, type ChatMessage, type ChatRequest, type ChatTurn, type Fetch, type ToolCall } from "./core.ts";

/**
 * Native tool calling per provider API, one request per turn. The adapters in
 * providers.ts attach these as `chat`. Semantics differ by provider and are
 * not papered over:
 *
 * | Provider  | Tool calling | Forced choice                 | Replayed state                          |
 * | --------- | ------------ | ----------------------------- | --------------------------------------- |
 * | OpenAI    | Responses `function` tools | `required` / named | output items (`store: false`)        |
 * | Anthropic | `tool_use` blocks           | `any` / named      | content blocks                       |
 * | Gemini    | `functionCall` parts        | `ANY` (+ allowed)  | parts incl. `thoughtSignature`       |
 * | Ollama    | `tool_calls` (model-dependent) | **not supported** | none (no ids; ids are synthesized) |
 *
 * Assistant `raw` is replayed only to the provider that produced it.
 */

const parseArgs = (value: unknown): unknown => {
  if (typeof value !== "string") return value ?? {};
  try {
    return JSON.parse(value || "{}");
  } catch {
    return undefined;
  }
};

// --- OpenAI Responses API -----------------------------------------------------

interface OpenAIItem { type: string; call_id?: string; name?: string; arguments?: string; content?: { type: string; text?: string; refusal?: string }[]; encrypted_content?: string }

export function openaiChat(options: { model: string; apiKey?: string; baseUrl: string; effort?: string; fetch: Fetch }) {
  return async (request: ChatRequest): Promise<ChatTurn> => {
    if (!options.apiKey) throw new ProviderError("OPENAI_API_KEY is not set", "config", { provider: "openai" });
    const input = request.messages.flatMap((m): unknown[] => {
      if (m.role === "user") return [{ role: "user", content: m.content }];
      if (m.role === "tool") return [{ type: "function_call_output", call_id: m.callId, output: m.content }];
      // Reasoning items can only be replayed with their encrypted content when nothing is stored server-side.
      if (m.provider === "openai" && Array.isArray(m.raw)) return (m.raw as OpenAIItem[]).filter((i) => i.type !== "reasoning" || i.encrypted_content);
      return [
        ...(m.content ? [{ role: "assistant", content: m.content }] : []),
        ...m.toolCalls.map((c) => ({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.arguments ?? {}) })),
      ];
    });
    const choice = request.toolChoice;
    const body = (await postJson(options.fetch, "openai", `${options.baseUrl}/responses`, { authorization: `Bearer ${options.apiKey}` }, {
      model: options.model,
      instructions: request.system,
      input,
      store: false,
      max_output_tokens: request.maxOutputTokens,
      tools: request.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false })),
      tool_choice: typeof choice === "string" ? choice : { type: "function", name: choice.name },
      ...(options.effort ? { reasoning: { effort: options.effort }, include: ["reasoning.encrypted_content"] } : {}),
    }, request.signal)) as { model?: string; status?: string; incomplete_details?: { reason?: string } | null; output?: OpenAIItem[]; usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } } };
    const output = body.output ?? [];
    const parts = output.filter((i) => i.type === "message").flatMap((i) => i.content ?? []);
    if (parts.some((p) => p.type === "refusal")) throw new ProviderError("openai refused", "refused", { provider: "openai" });
    if (body.status === "incomplete")
      throw new ProviderError(`openai response incomplete (${body.incomplete_details?.reason ?? "unknown"})`, body.incomplete_details?.reason === "content_filter" ? "refused" : "truncated", { provider: "openai" });
    const usage = body.usage;
    const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
    return {
      text: parts.filter((p) => p.type === "output_text").map((p) => p.text).join(""),
      toolCalls: output.filter((i) => i.type === "function_call").map((i, n) => ({ id: i.call_id ?? `call_${n}`, name: i.name ?? "", arguments: parseArgs(i.arguments) })),
      usage: usage ? { inputTokens: usage.input_tokens - cached, cachedInputTokens: cached, outputTokens: usage.output_tokens, reasoningTokens: usage.output_tokens_details?.reasoning_tokens } : null,
      servedModel: body.model ?? options.model,
      raw: output,
    };
  };
}

// --- Anthropic Messages API ---------------------------------------------------

/** Consecutive tool results become one user turn of `tool_result` blocks, as the Messages API requires. */
function anthropicMessages(messages: ChatMessage[]) {
  const out: Anthropic.MessageParam[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      const blocks = m.provider === "anthropic" && Array.isArray(m.raw) ? (m.raw as Anthropic.ContentBlockParam[]) : [
        ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
        ...m.toolCalls.map((c) => ({ type: "tool_use" as const, id: c.id, name: c.name, input: (c.arguments ?? {}) as Record<string, unknown> })),
      ];
      out.push({ role: "assistant", content: blocks });
    } else {
      const block: Anthropic.ToolResultBlockParam = { type: "tool_result", tool_use_id: m.callId, content: m.content };
      const last = out.at(-1);
      if (last?.role === "user" && Array.isArray(last.content) && last.content.every((b) => b.type === "tool_result")) last.content.push(block);
      else out.push({ role: "user", content: [block] });
    }
  }
  return out;
}

export function anthropicChat(client: Anthropic, model: string) {
  return async (request: ChatRequest): Promise<ChatTurn> => {
    const choice = request.toolChoice;
    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: request.maxOutputTokens,
        system: request.system,
        messages: anthropicMessages(request.messages),
        tools: request.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Anthropic.Tool.InputSchema })),
        tool_choice: choice === "auto" ? { type: "auto" } : choice === "required" ? { type: "any" } : { type: "tool", name: choice.name },
      }, { signal: request.signal });
    } catch (error) {
      if (request.signal?.aborted || error instanceof Anthropic.APIUserAbortError) throw error;
      if (error instanceof Anthropic.APIConnectionTimeoutError) throw new ProviderError("anthropic request timed out", "timeout", { provider: "anthropic" });
      if (error instanceof Anthropic.APIConnectionError) throw new ProviderError("anthropic unreachable", "unavailable", { provider: "anthropic" });
      if (error instanceof Anthropic.APIError && typeof error.status === "number") throw httpError("anthropic", error.status, error.headers as Headers | undefined);
      throw error;
    }
    if (response.stop_reason === "refusal") throw new ProviderError("anthropic refused", "refused", { provider: "anthropic" });
    if (response.stop_reason === "max_tokens") throw new ProviderError("anthropic output truncated (max_tokens)", "truncated", { provider: "anthropic" });
    return {
      text: response.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
      toolCalls: response.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, arguments: b.input }] : [])),
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens, cachedInputTokens: response.usage.cache_read_input_tokens ?? 0 },
      servedModel: response.model,
      raw: response.content,
    };
  };
}

// --- Gemini generateContent ---------------------------------------------------

interface GeminiPart { text?: string; thought?: boolean; functionCall?: { id?: string; name: string; args?: unknown }; functionResponse?: unknown; thoughtSignature?: string }
const GEMINI_BLOCKED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "LANGUAGE", "IMAGE_SAFETY", "MALFORMED_FUNCTION_CALL"]);

export function geminiChat(options: { model: string; apiKey?: string; baseUrl: string; fetch: Fetch }) {
  return async (request: ChatRequest): Promise<ChatTurn> => {
    if (!options.apiKey) throw new ProviderError("GEMINI_API_KEY is not set", "config", { provider: "gemini" });
    const contents: { role: "user" | "model"; parts: GeminiPart[] }[] = [];
    for (const m of request.messages) {
      if (m.role === "user") contents.push({ role: "user", parts: [{ text: m.content }] });
      else if (m.role === "assistant") {
        // Gemini 3 rejects a function-calling history without the original thought signatures.
        const parts = m.provider === "gemini" && Array.isArray(m.raw) ? (m.raw as GeminiPart[]) : [
          ...(m.content ? [{ text: m.content }] : []),
          ...m.toolCalls.map((c) => ({ functionCall: { id: c.id, name: c.name, args: c.arguments ?? {} } })),
        ];
        contents.push({ role: "model", parts });
      } else {
        const part = { functionResponse: { id: m.callId, name: m.name, response: { result: parseArgs(m.content) ?? m.content } } };
        const last = contents.at(-1);
        if (last?.role === "user" && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
        else contents.push({ role: "user", parts: [part] });
      }
    }
    const choice = request.toolChoice;
    const body = (await postJson(options.fetch, "gemini", `${options.baseUrl}/models/${encodeURIComponent(options.model)}:generateContent`, { "x-goog-api-key": options.apiKey }, {
      systemInstruction: { parts: [{ text: request.system }] },
      contents,
      tools: [{ functionDeclarations: request.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }],
      toolConfig: { functionCallingConfig: choice === "auto" ? { mode: "AUTO" } : { mode: "ANY", ...(typeof choice === "object" ? { allowedFunctionNames: [choice.name] } : {}) } },
      generationConfig: { maxOutputTokens: request.maxOutputTokens },
    }, request.signal)) as { modelVersion?: string; promptFeedback?: { blockReason?: string }; candidates?: { finishReason?: string; content?: { parts?: GeminiPart[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number } };
    if (body.promptFeedback?.blockReason) throw new ProviderError(`gemini blocked the prompt (${body.promptFeedback.blockReason})`, "refused", { provider: "gemini" });
    const candidate = body.candidates?.[0];
    if (candidate?.finishReason === "MAX_TOKENS") throw new ProviderError("gemini output truncated (MAX_TOKENS)", "truncated", { provider: "gemini" });
    if (candidate?.finishReason && GEMINI_BLOCKED.has(candidate.finishReason))
      throw new ProviderError(`gemini stopped (${candidate.finishReason})`, candidate.finishReason === "MALFORMED_FUNCTION_CALL" ? "invalid_output" : "refused", { provider: "gemini" });
    const parts = candidate?.content?.parts ?? [];
    const meta = body.usageMetadata;
    const cached = meta?.cachedContentTokenCount ?? 0;
    return {
      text: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(""),
      toolCalls: parts.flatMap((p, n) => (p.functionCall ? [{ id: p.functionCall.id ?? `call_${n}`, name: p.functionCall.name, arguments: p.functionCall.args ?? {} }] : [])),
      usage: meta ? { inputTokens: (meta.promptTokenCount ?? 0) - cached, cachedInputTokens: cached, outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0), reasoningTokens: meta.thoughtsTokenCount } : null,
      servedModel: body.modelVersion ?? options.model,
      raw: parts,
    };
  };
}

// --- Ollama /api/chat ---------------------------------------------------------

export function ollamaChat(options: { model: string; baseUrl: string; fetch: Fetch }) {
  return async (request: ChatRequest): Promise<ChatTurn> => {
    // Ollama's API has no tool_choice: forcing must not be silently downgraded to a hint.
    if (request.toolChoice !== "auto") throw new ProviderError("ollama cannot force a tool call (no tool_choice)", "unsupported", { provider: "ollama" });
    const messages = [{ role: "system", content: request.system }, ...request.messages.map((m) =>
      m.role === "tool" ? { role: "tool", tool_name: m.name, content: m.content }
      : m.role === "user" ? m
      : { role: "assistant", content: m.content, tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments ?? {} } })) })];
    const body = (await postJson(options.fetch, "ollama", `${options.baseUrl}/api/chat`, {}, {
      model: options.model,
      stream: false,
      think: false,
      options: { temperature: 0, num_predict: request.maxOutputTokens },
      messages,
      tools: request.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
    }, request.signal)) as { model?: string; message?: { content?: string; tool_calls?: { id?: string; function: { name: string; arguments: unknown } }[] }; done_reason?: string; prompt_eval_count?: number; eval_count?: number };
    if (body.done_reason === "length") throw new ProviderError("ollama output truncated (context or token limit)", "truncated", { provider: "ollama" });
    const calls: ToolCall[] = (body.message?.tool_calls ?? []).map((c, n) => ({ id: c.id ?? `call_${n}`, name: c.function.name, arguments: parseArgs(c.function.arguments) }));
    return {
      text: body.message?.content ?? "",
      toolCalls: calls,
      usage: body.prompt_eval_count === undefined ? null : { inputTokens: body.prompt_eval_count, outputTokens: body.eval_count ?? 0, cachedInputTokens: 0 },
      servedModel: body.model ?? options.model,
    };
  };
}
