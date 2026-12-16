// Provider contract for conversational tool calling: every adapter, against a
// fake fetch, sends tools and tool choice the way its API documents, replays
// its own state, parses tool calls, and maps failures to the shared codes.
// No network, no credentials.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatClient, type AiCallRecord } from "./client.ts";
import { ProviderError, type ChatMessage, type ChatRequest, type ModelProvider } from "./core.ts";
import { anthropicAdapter, geminiAdapter, ollamaAdapter, openaiAdapter } from "./providers.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function fakeFetch(answer: (body: Record<string, unknown>) => Response) {
  const seen: Record<string, unknown>[] = [];
  const impl = (async (_input: string | URL | Request, init?: RequestInit) => {
    if (init?.signal?.aborted) throw init.signal.reason;
    const body = JSON.parse(String(init?.body ?? "{}"));
    seen.push(body);
    return answer(body);
  }) as typeof fetch;
  return { impl, seen };
}

const tools = [{ name: "compareSuppliers", description: "d", parameters: { type: "object", properties: { comparisonId: { type: "string" } }, required: ["comparisonId"] } }];
const history: ChatMessage[] = [
  { role: "user", content: "Which supplier is cheapest?" },
  { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "compareSuppliers", arguments: { comparisonId: "x" } }] },
  { role: "tool", callId: "c1", name: "compareSuppliers", content: "{\"facts\":[]}" },
];
const request = (toolChoice: ChatRequest["toolChoice"] = "required"): ChatRequest => ({ system: "sys", messages: history, tools, toolChoice, maxOutputTokens: 500 });

interface Case {
  make: (f: typeof fetch) => ModelProvider;
  toolCall: unknown;
  /** The forced-choice field as the API expects it, for "required" and a named tool. */
  choice: (body: Record<string, unknown>) => unknown;
  required: unknown;
  named: unknown;
  /** Where the tool result went in the replayed history. */
  toolResult: (body: Record<string, unknown>) => unknown;
  truncated: unknown;
  refused: unknown;
}

const cases: Record<string, Case> = {
  openai: {
    make: (f) => openaiAdapter({ model: "m", apiKey: "k", fetch: f }),
    toolCall: { model: "m", status: "completed", output: [{ type: "function_call", call_id: "call_9", name: "compareSuppliers", arguments: "{\"comparisonId\":\"y\"}" }], usage: { input_tokens: 40, output_tokens: 5 } },
    choice: (b) => b.tool_choice, required: "required", named: { type: "function", name: "submit_answer" },
    toolResult: (b) => (b.input as { type?: string; call_id?: string; output?: string }[]).find((i) => i.type === "function_call_output"),
    truncated: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] },
    refused: { status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] },
  },
  anthropic: {
    make: (f) => anthropicAdapter({ model: "claude-test", apiKey: "k", fetch: f }),
    toolCall: { id: "msg", type: "message", role: "assistant", model: "claude-test", stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_9", name: "compareSuppliers", input: { comparisonId: "y" } }], usage: { input_tokens: 40, output_tokens: 5 } },
    choice: (b) => b.tool_choice, required: { type: "any" }, named: { type: "tool", name: "submit_answer" },
    toolResult: (b) => ((b.messages as { role: string; content: unknown }[])[2].content as { type: string }[])[0],
    truncated: { id: "m", type: "message", role: "assistant", model: "c", stop_reason: "max_tokens", content: [], usage: { input_tokens: 1, output_tokens: 1 } },
    refused: { id: "m", type: "message", role: "assistant", model: "c", stop_reason: "refusal", content: [], usage: { input_tokens: 1, output_tokens: 1 } },
  },
  gemini: {
    make: (f) => geminiAdapter({ model: "g", apiKey: "k", fetch: f }),
    toolCall: { modelVersion: "g", candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { id: "fc9", name: "compareSuppliers", args: { comparisonId: "y" } }, thoughtSignature: "sig" }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 5 } },
    choice: (b) => (b.toolConfig as { functionCallingConfig: unknown }).functionCallingConfig, required: { mode: "ANY" }, named: { mode: "ANY", allowedFunctionNames: ["submit_answer"] },
    toolResult: (b) => ((b.contents as { parts: unknown[] }[])[2].parts[0]),
    truncated: { candidates: [{ finishReason: "MAX_TOKENS" }] },
    refused: { candidates: [{ finishReason: "SAFETY" }] },
  },
};

for (const [name, c] of Object.entries(cases)) {
  test(`${name}: native tool calls, forced choice, replay and failures`, async () => {
    const ok = fakeFetch(() => json(c.toolCall));
    const provider = c.make(ok.impl);
    assert.equal(provider.capabilities.toolCalling, true);
    assert.equal(provider.capabilities.forcedToolChoice, true);
    const turn = await provider.chat!(request());
    assert.equal(turn.toolCalls.length, 1);
    assert.equal(turn.toolCalls[0].name, "compareSuppliers");
    assert.deepEqual(turn.toolCalls[0].arguments, { comparisonId: "y" });
    assert.equal(turn.usage?.inputTokens, 40);
    assert.deepEqual(c.choice(ok.seen[0]), c.required);
    assert.ok(JSON.stringify(c.toolResult(ok.seen[0])).includes("c1"), "tool result carries the call id");
    await provider.chat!(request({ name: "submit_answer" }));
    assert.deepEqual(c.choice(ok.seen[1]), c.named);
    // The provider's own assistant output is replayed verbatim (Gemini thought signatures, OpenAI items).
    await provider.chat!({ ...request(), messages: [...history, { role: "assistant", content: "", toolCalls: turn.toolCalls, provider: provider.name, raw: turn.raw }] });
    assert.ok(JSON.stringify(ok.seen[2]).includes(name === "gemini" ? "sig" : name === "openai" ? "call_9" : "toolu_9"));
    for (const [body, code] of [[c.truncated, "truncated"], [c.refused, "refused"]] as const)
      await assert.rejects(c.make(fakeFetch(() => json(body)).impl).chat!(request()), (e: ProviderError) => e.code === code);
    await assert.rejects(c.make(fakeFetch(() => json({ error: {} }, 429)).impl).chat!(request()), (e: ProviderError) => e.code === "rate_limited");
  });
}

test("ollama: tool calls without ids get stable ids, and forced choice is refused rather than faked", async () => {
  const ok = fakeFetch(() => json({ model: "q", message: { content: "", tool_calls: [{ function: { name: "compareSuppliers", arguments: { comparisonId: "y" } } }] }, done_reason: "stop", prompt_eval_count: 9, eval_count: 2 }));
  const provider = ollamaAdapter({ model: "q", fetch: ok.impl });
  assert.equal(provider.capabilities.forcedToolChoice, false);
  const turn = await provider.chat!(request("auto"));
  assert.deepEqual(turn.toolCalls, [{ id: "call_0", name: "compareSuppliers", arguments: { comparisonId: "y" } }]);
  assert.deepEqual((ok.seen[0].messages as { role: string }[]).map((m) => m.role), ["system", "user", "assistant", "tool"]);
  await assert.rejects(provider.chat!(request("required")), (e: ProviderError) => e.code === "unsupported");
});

test("chat client: retries retryable failures, records usage and cost, never retries cancellation", async () => {
  let n = 0;
  const flaky = fakeFetch(() => (++n === 1 ? json({}, 503) : json(cases.anthropic.toolCall)));
  const config = { workload: "copilot" as const, primary: anthropicAdapter({ model: "claude-opus-5-5", apiKey: "k", fetch: flaky.impl }), fallbacks: [], timeoutMs: 5000, maxAttempts: 2 };
  const client = createChatClient(config, { sleep: async () => {} });
  const calls: AiCallRecord[] = [];
  await client.chat({ ...request(), traceId: "t", promptVersion: "p", calls });
  assert.equal(calls[0].attempts, 2);
  assert.equal(calls[0].outcome, "ok");
  assert.equal(calls[0].costUsd, "0.00026");
  assert.ok(!JSON.stringify(calls).includes("cheapest"), "records carry no conversation text");
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(client.chat({ ...request(), traceId: "t", promptVersion: "p", calls, signal: abort.signal }), (e: ProviderError) => e.code === "cancelled");
  assert.throws(() => createChatClient({ ...config, fallbacks: [config.primary] }), (e: ProviderError) => e.code === "unsupported");
});
