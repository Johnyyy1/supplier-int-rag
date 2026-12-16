# AI infrastructure

Provider-neutral model access for every AI workload. Code: `src/server/ai/`. Status as of 2026-12-13 (Milestone 1.2).

Local Ollama with Qwen on an Apple Silicon laptop is a **development and test backend only**. Its latency and quality are not production numbers, and nothing here is tuned around it. Production providers and models will be chosen by the benchmark in [evaluation-strategy.md](evaluation-strategy.md).

Setting an external embedding provider now also sends document chunk text after ingestion. Enabling external `AI_COMMERCIAL_TERMS_PROVIDER` sends selected supplier clauses. Obtain data-owner authorization for each workload. Leave both unset for deterministic terms and lexical document search. Local Ollama is for development only.

## Layout

| File | Role |
| --- | --- |
| `core.ts` | Request/usage types, `ProviderError` with normalized codes, Retry-After parsing, JSON-schema export, runtime output validation |
| `providers.ts` | One adapter per API: Ollama `/api/chat`, OpenAI Responses API, Anthropic Messages (official SDK), Gemini `generateContent`; plus `mockAdapter` for CI |
| `client.ts` | Timeouts, retries, cancellation, fallback, telemetry records, cost totals |
| `config.ts` | Per-workload configuration from the environment, capability checks, fallback authorization |
| `pricing.ts` | Sourced prices and exact-decimal cost estimates |

The pipeline depends only on `ModelClient` (`name`, `model`, `generate`). Adapters send exactly one request per call and never retry: retries and fallback are client policy, identical for every provider. The Anthropic SDK's own retries are disabled for that reason.

## Workloads and configuration

Each workload is configured independently. One model is not assumed to suit every job.

```
AI_<WORKLOAD>_PROVIDER      ollama | openai | anthropic | gemini
AI_<WORKLOAD>_MODEL         required for commercial providers (never defaulted)
AI_<WORKLOAD>_FALLBACK      optional, "provider:model,provider:model"
AI_<WORKLOAD>_TIMEOUT_MS    per attempt, default 180000
AI_<WORKLOAD>_MAX_ATTEMPTS  per provider, default 3
AI_<WORKLOAD>_EFFORT        reasoning effort, only where the API has one
WORKLOAD = EXTRACTION | COMMERCIAL_TERMS | MATCHING | EMBEDDINGS | RERANKING | COPILOT
```

Credentials: `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` (or the Anthropic SDK credential chain). Base URLs: `OLLAMA_URL`, `OPENAI_BASE_URL`, `GEMINI_BASE_URL`, `ANTHROPIC_BASE_URL`. Keys are read only in `config.ts`, passed to adapters, and never logged, described or stored. Milestone 1 variables (`EXTRACTION_PROVIDER`, `OLLAMA_MODEL`, `ANTHROPIC_MODEL`) still configure extraction. Only local Ollama keeps a development default model.

| Workload | Used by | Status |
| --- | --- | --- |
| extraction | Offer header always. Line items when the table mapper does not recognize the layout | Implemented |
| commercial_terms | Optional fallback for ambiguous or unstructured clauses | `AI_COMMERCIAL_TERMS_*` selects a separate client. At most 60 segments per run. Citations must resolve verbatim and values are parsed locally. Every output awaits review. |
| matching | Reserved. Matching is deterministic and makes no model calls; a model may only ever explain, never establish equivalence | Config only |
| embeddings | Matching candidates and document chunks (semantic channel) | Implemented in `embeddings.ts`, separate from `createModelClient`: Ollama, OpenAI, Gemini, mock. `AI_EMBEDDINGS_MODEL` and `AI_EMBEDDINGS_DIMENSIONS` are required, there is no fallback, and `AI_EMBEDDINGS_VERSION` forces re-indexing. Only Ollama is live-verified (`qwen3-embedding:0.6b`, 1024 dimensions) |
| reranking | M3, only if evaluation shows a gain | Config only |
| copilot | Procurement Copilot conversations with native tool calling (`chat.ts`, [copilot.md](copilot.md)) | Implemented. No fallbacks. `AI_COPILOT_PROVIDER=scripted` selects a deterministic planner without a model. Limits: `AI_COPILOT_MAX_STEPS`, `_MAX_TOOL_CALLS`, `_TURN_TIMEOUT_MS`, `_MAX_TOKENS`, `_MAX_OUTPUT_TOKENS`, `_MAX_COST_USD`, `_TOOL_RESULT_CHARS`, `_HISTORY_TURNS`. External models without a configured price are refused while a cost ceiling is set |

## Capabilities

Adapters declare what the provider API natively offers. Configuration fails when a workload needs something the provider lacks. Nothing is emulated.

| Provider | Structured output | Embeddings API | Reasoning effort |
| --- | --- | --- | --- |
| Ollama | `format` JSON schema | yes | no |
| OpenAI | `text.format` json_schema, `strict: true` | yes | yes |
| Anthropic | `output_config.format` json_schema | **no** (configuring it for embeddings fails) | yes (`output_config.effort`) |
| Gemini | `responseMimeType` + `responseJsonSchema` | yes | not wired |

Conversations (`chat.ts`) use native tool calling. OpenAI, Anthropic and Gemini support forcing a tool call. Ollama does not, and the adapter refuses a forced choice as `unsupported` instead of ignoring it. No adapter streams tokens. The Copilot streams progress events, not model text.

All structured output is validated again with zod at runtime, whatever the provider promised.

## Failure semantics

| Code | Meaning | Retried | Falls back |
| --- | --- | --- | --- |
| `timeout` | Attempt exceeded `TIMEOUT_MS` | yes | yes, after retries |
| `rate_limited` | HTTP 429. `Retry-After` honored up to 60 s; longer waits end the attempt so the job queue reschedules | yes | yes |
| `unavailable` | Network error, 5xx, non-JSON body | yes | yes |
| `invalid_output` | Not JSON, or fails the schema | yes | yes |
| `truncated` | Output-token limit reached | no | no |
| `refused` | Provider declined (safety, content filter) | no | no |
| `auth`, `bad_request`, `config`, `unsupported` | Fix configuration or request | no | no |
| `cancelled` | Caller's signal aborted (job timeout, shutdown) | no | no |

Backoff is exponential with full jitter (base 1 s, cap 60 s). Programming errors are rethrown, not retried. The job queue adds its own bounded retries (3 attempts with 30 s and 2 min backoff) on top of client retries.

**Fallback policy.** Fallbacks run only after the primary exhausted its retries on a retryable failure. They never run on refusal or truncation, because routing a document elsewhere for those reasons would silently move sensitive content. A fallback to a different external provider fails configuration unless `AI_ALLOW_EXTERNAL_FALLBACK=true`. Anthropic's server-side refusal fallback (another Claude model, same provider) is opt-in with `AI_ANTHROPIC_REFUSAL_FALLBACK=true`. When enabled, the model that actually answered is recorded as `servedModel`.

**Data boundary.** Ollama on a loopback URL is `local`. Everything else, including a remote Ollama, is `external` and recorded as such per call.

## Telemetry and cost

Every request produces one `AiCallRecord` per provider tried: trace id (the job id in the worker), workload, provider, configured and served model, data boundary, prompt version, attempts, outcome code, latency, normalized token usage (uncached input, cached input, output including reasoning) and estimated cost. Records never contain prompt or document text. They are stored per extraction run in `extraction_runs.diagnostics.aiCalls`, with totals in `diagnostics.ai`. The worker logs only the totals.

Cost is computed with exact decimals from `pricing.ts`. Built-in prices exist only where a source is recorded: Anthropic list prices as cached in the Claude API reference on 2026-11-03. Other models report `costUsd: null` until priced through `AI_PRICING_JSON`. Local inference reports 0. A run's total is null if any call's price is unknown. Estimates are not invoices.

## Prompt and schema versioning

`PROMPT_VERSION` (`offer-extract@2026-11-03.4`), `SCHEMA_VERSION` (`offer-v3`) and `TABLE_MAPPER_VERSION` (`table-map@2026-12-13.1`) are stored on every run and in every eval result. Change the version string whenever prompt text, schema or mapping rules change.

## Tests

| Suite | Runs by default | What it proves |
| --- | --- | --- |
| `ai.test.ts`: provider contract | yes | For all four adapters, against a fake `fetch`: schema sent, output validated, usage normalized, and 429/5xx/401/400/invalid JSON/schema mismatch/truncation/refusal/network/cancel mapped to the same codes |
| `ai.test.ts`: client and config | yes | Backoff, Retry-After, timeout per attempt, cancellation without retry or fallback, fallback order and records, no prompt text in records, cost arithmetic, config validation, external-fallback authorization |
| `ai.test.ts`: pipeline | yes | Table path makes one model call; model path makes 1 + chunks; telemetry is attached |
| `chat.test.ts` | yes | Tool calling for all four adapters against fake HTTP: tool specs, forced choice, replay of provider items, truncation, refusal, 429; Ollama refuses forced choice; the chat client retries, prices, cancels and refuses fallbacks |
| `live.test.ts` | no, opt-in via `AI_LIVE_TESTS=ollama[,openai,anthropic,gemini]` plus `AI_LIVE_<PROVIDER>_MODEL` | One synthetic request per provider. Commercial runs are paid and need explicit authorization |

No standard test needs credentials or network access.

## Verification status

| Item | Status |
| --- | --- |
| Ollama adapter | Verified live: contract tests, opt-in live test (7.0 s synthetic call), full regression eval and browser ingestion acceptance on 2026-12-13 |
| OpenAI, Gemini, Anthropic adapters | **Unverified against the live APIs.** Request and response shapes come from the providers' reference documentation and are covered by fake-fetch contract tests. No paid call was made. Gemini also offers a newer Interactions API; this adapter uses `generateContent`, which the reference still lists |
| Tool calling (`chat.ts`) | Ollama verified locally with `qwen3.5:9b-q4_K_M` through the Copilot evaluation (M4 report). OpenAI, Anthropic and Gemini tool calling is **unverified against the live APIs**; no paid call was made |
| Cost estimates | Arithmetic tested. Only Anthropic prices are sourced |

Before a commercial provider handles real supplier documents: run its live test, then the extraction benchmark with an explicit budget, and confirm the provider's data-retention terms for this use.
