# Procurement Copilot (Milestone 4)

The Copilot answers a buyer's questions about one project: lowest verified price, cost-minimizing supplier mix, supplier limits, exclusions, quantity changes, delivery and payment terms, missing information and changes against an earlier comparison. A single bounded agent plans tool calls. Every amount comes from the deterministic procurement engine or a reviewed record. Every document statement carries a citation that is resolved again before display. The model writes the wording, never the numbers.

The Copilot is read-only. It cannot place orders, contact suppliers, approve terms, change matches or save comparisons. It runs only with the existing development authentication (Basic Auth, one workspace per deployment). **It is not production-ready multi-tenant software.** See [Security](#security-and-isolation).

## Request flow

```
UI (/copilot) ── POST /api/copilot/conversations/:id/messages ──► startTurn
                                                                    │ validate (zod), owner check, per-conversation lock
                                                                    ▼
                                                              runCopilot (agent.ts)
             ┌──────────────── loop ≤ maxSteps ────────────────────┐
             │ ChatClient.chat(system, history, tools, toolChoice) │  provider-neutral (ai/chat.ts)
             │   → tool calls → enforceScope → executeTool         │  read-only snapshot, 3 s statement timeout
             │   → facts F1..Fn + data rendered as tool results    │
             └──── submit_answer(ModelAnswer) ─────────────────────┘
                                                                    ▼
                                verifyAnswer: placeholders → facts, numbers, dates, citations re-resolved
                                buildTables: predefined tables from tool results only
                                                                    ▼
                          persist question + VerifiedAnswer + memory + metrics; SSE "answer"
```

The response is a server-sent event stream of `accepted`, `progress` (model step or verification), `tool` (name, state, duration) and finally `answer`. Model text is never streamed before verification, so the progress view shows which tools run and how long they take, not partial prose. Closing the connection cancels the stream and the turn. The turn is stored as `cancelled`.

## Providers

`src/server/ai/chat.ts` adds conversational tool calling beside the existing structured-output clients. Messages, tool specifications, tool calls, tool results, usage, cancellation and error codes use one provider-neutral shape (`ChatRequest`, `ChatTurn`, `ToolCall`). Provider-specific items are replayed unchanged, for example reasoning items, Gemini thought signatures and Anthropic `tool_use` blocks.

| Capability | OpenAI (Responses) | Anthropic (Messages) | Gemini (`generateContent`) | Ollama (`/api/chat`) |
| --- | --- | --- | --- | --- |
| Native tool calling | yes | yes | yes | yes, model dependent |
| Forced tool choice (`required` / named) | yes | yes (`any` / `tool`) | yes (`ANY` + allowed names) | **no**, the adapter refuses it as `unsupported` |
| Token streaming | not used | not used | not used | not used |
| Structured final answer | `submit_answer` tool, validated locally | same | same | same |
| Usage and cost | tokens, priced only if configured | tokens, sourced list prices | tokens, priced only if configured | tokens, cost 0 (local) |
| Live verification | **not verified** (no paid calls) | **not verified** | **not verified** | verified locally with Qwen 3.5 9B (see report) |

The final answer is a terminal `submit_answer` tool call rather than provider-native structured output. That one mechanism works with every adapter and leaves validation to one zod schema (`ModelAnswer`). With forced choice the agent requires a tool call on every step and names `submit_answer` when a limit is reached. Without it (Ollama) the agent sends one reminder when the model answers in plain text, then gives up with a `failed` answer instead of showing unvalidated text. Fallback providers are refused for conversations because a tool-call history cannot move between providers mid-turn. Contract tests (`ai/chat.test.ts`) cover all four adapters against fake HTTP, including forced choice, replay, truncation, refusal and rate limiting.

Ollama/Qwen is for local development and testing only. Production model selection needs the benchmark below with an approved provider, credentials, a data-transfer agreement and a budget.

## Orchestration and limits

One agent. The task is a short plan over a few deterministic tools, so several cooperating agents would add cost and failure modes without a measured benefit.

| Limit | Default | Variable | On reaching it |
| --- | --- | --- | --- |
| Model steps | 6 | `AI_COPILOT_MAX_STEPS` (≤ 12) | only `submit_answer` is offered |
| Tool calls | 8 | `AI_COPILOT_MAX_TOOL_CALLS` (≤ 20) | further calls return `tool_call_limit` |
| Turn deadline | 120 s | `AI_COPILOT_TURN_TIMEOUT_MS` | turn ends, `limit_reached` |
| Tokens per turn | 100,000 | `AI_COPILOT_MAX_TOKENS` | turn ends, `limit_reached` |
| Cost per turn | 0.50 USD | `AI_COPILOT_MAX_COST_USD` (`none` to disable) | turn ends. External models without a price are refused at startup |
| Output tokens per call | 3,000 | `AI_COPILOT_MAX_OUTPUT_TOKENS` | provider `truncated` error |
| Tool result size | 16,000 chars | `AI_COPILOT_TOOL_RESULT_CHARS` | facts first, data truncated and marked |
| History | 6 turns | `AI_COPILOT_HISTORY_TURNS` | older turns omitted |
| Per attempt | 90 s, 2 attempts | `AI_COPILOT_TIMEOUT_MS`, `AI_COPILOT_MAX_ATTEMPTS` | retried, then failed |

An identical repeated call returns `duplicate_call` without running. Two repeats force the final answer.

**Across instances (M5.1, `copilot/lease.ts`).** A running turn holds a row in `copilot_turn_leases`. It is reserved in a transaction that takes a per-workspace advisory lock, removes expired leases, and checks one turn per conversation (409), `COPILOT_MAX_ACTIVE_PER_USER` (2) and `COPILOT_MAX_ACTIVE_PER_WORKSPACE` (6) (429). The holder renews the lease every `COPILOT_LEASE_SECONDS / 3` (default 30 s TTL). If its process dies, the lease expires and the next request takes over. A token fences commits: the question, the answer, the conversation update and the lease release are written in one transaction only while the holder's token is still in the row. A holder that lost its lease aborts its model call and stores nothing.

The client sends a `requestKey` (UUID) per question. A retry with the same key gets the stored answer replayed without inference; while the first attempt still runs it gets 409 `turn_in_progress` (another question gets `conversation_busy`). A crashed attempt stores nothing, so its retry runs again; the tokens it used are spent. Tested with separate Node processes in `src/server/copilot-orchestration.test.ts`.

Configuration: `AI_COPILOT_PROVIDER` and `AI_COPILOT_MODEL` as for every workload ([AI infrastructure](ai-infrastructure.md)). `AI_COPILOT_PROVIDER=scripted` selects a deterministic keyword planner (`copilot/scripted.ts`) with no language model. It is used for browser tests, CI and demos and is labeled in the interface. When nothing is configured, conversations stay readable and asking returns 503.

## Tool registry and authorization

`copilot/tools.ts` reuses the M3 registry (`runCopilotTool`) and adds three tools. Each contract declares a strict input schema, an output schema (in the registry), an authority class, an effect, its source-reference contract and its limits.

| Tool | Authority | Effect |
| --- | --- | --- |
| `getProjectOverview`, `listComparisonHistory`, `lookupSupplier`, `lookupProduct` | lookup | read |
| `getProcurementRequest`, `getComparisonSummary`, `compareSuppliers`, `getEligibleOffers`, `getSourceEvidence`, `explainMissingInformation` | authoritative (stored snapshot or record) | read |
| `calculateScenarios`, `compareSnapshots` | derived (deterministic recalculation, not saved) | transient calculation |
| `searchSupplierDocuments` | provisional (untrusted document text) | read |
| `retrieveCommercialEvidence` | mixed (approved terms vs. unreviewed proposals) | read |

No tool writes data, runs SQL, shell, code or network requests. `verifyCitation` stays internal. Authorization does not depend on the model:

- The workspace and user come from the authenticated session. A tool schema has no workspace field, and an unknown field fails strict validation.
- `enforceScope` binds every call to the conversation's project. A missing `projectId` is filled in. A foreign `projectId`, `comparisonId`, `baseComparisonId`, `requestId`, `documentId` or `documentVersionId` is refused as `not_found_or_not_authorized`, the same answer as a nonexistent id.
- Each tool runs in a read-only snapshot with a 3 s statement timeout. SQL predicates repeat the workspace filter.
- Citation previews in the interface are resolved again on every request against the conversation owner, workspace and project.

## Answer contract and verification

The model returns `ModelAnswer` through `submit_answer`: status, language, a 1–3 sentence summary, at most 12 typed claims with citations, up to three table requests, assumptions, missing information, conflicts, next steps and an optional clarification. The server turns it into `VerifiedAnswer` (`src/lib/copilot/types.ts`). The interface renders only that type with predefined components. It never renders model-generated markup.

**Facts.** Every tool result adds facts to a turn ledger (`F1…Fn`). A fact carries the exact decimal string, currency or unit, price basis, authority (`authoritative` stored result, `derived` recalculation, `document` source value), the tool and operation id and its scope (comparison, scenario, line, supplier). The model writes `{{F3}}` and the server displays the formatted value from the ledger. A partial supplier's sum is labeled as covering only the offered lines so it cannot be read as the price of the whole purchase.

**Deterministic checks** (`copilot/verify.ts`), per sentence and claim:

| Check | Result when it fails |
| --- | --- |
| Placeholder names an existing fact | `unknown_fact`, removed |
| Money in text equals a fact of the same currency | equal amounts become the fact itself. Other amounts: `unverified_amount` or `currency_mismatch`, removed unless quoted in cited evidence |
| Units match the fact | `unit_mismatch` |
| Other numbers occur in the question, tool data, cited evidence or are small counts | `unsupported_number` |
| Calculation and numeric claims reference facts | `no_tool_result` |
| Document claims have a citation that resolves (workspace, project, current version, quote match) | `invalid_citation` / `no_valid_citation`, removed |

Claim labels distinguish a verified calculation, a verified quote, a citation that resolves but whose wording is unverified (`citation_resolved`), interpretation and recommendation. `numbersInEvidence` records whether a claim's numbers occur in the cited text. It is a deterministic signal, not semantic entailment. No model judges whether a claim is true.

Removed parts are listed under *Removed during verification* with the reason, never as facts. Status follows from the result: `partial` when something was removed, `insufficient_evidence` when nothing material remains. Tables (`copilot/tables.ts`) come from tool results, not from model text: supplier comparison, allocation per scenario, line offers and snapshot delta, each with provenance (comparison, as-of date, currency, net/gross, transient or stored).

## Conversations and memory

Migration `0008` adds `copilot_conversations` (workspace, owner, optional project, title, pinned context ids, soft delete) and `copilot_messages` (role, content, status `complete|cancelled|failed`, verified answer, memory, trace id, metrics). Every query filters by workspace and owner. Opening the Copilot from the same place twice reuses the empty conversation.

Memory is not authoritative. It stores only the comparison ids used and the supplier orderings the user saw, so ordinal follow-ups ("vyřaď druhého dodavatele", "exclude the second supplier") can be resolved. If exactly one supplier matches across the shown orderings, it becomes an assumption stated in the answer. If several orderings disagree, or none exists, the Copilot asks without calling the model. Numbers are always recomputed by tools in the current turn.

## Interface

`/copilot` has the conversation list (a sheet below 1024 px), the context chips (project, request with comparison date, document), suggested questions for the context, the streamed tool progress with a stop button, and answers with fact values, tables, claims with verification state, numbered citations that load a live preview on expansion, missing information, conflicts, assumptions, next steps and the removed-content disclosure. Pages for projects, procurement requests (with the selected comparison) and documents link to it with *Zeptat se Copilota*. There is no product detail page to link from. Interface text is Czech. Answers and their section labels follow the question's language (Czech or English).

## Security and isolation

Tested in `src/server/copilot.test.ts` and `e2e/copilot.mjs`: cross-workspace ids and citations, model-supplied tenancy, out-of-project scope, other users in the same workspace, prompt injection inside supplier documents, fabricated amounts and sources, repeated and recursive calls, tool, step, token, cost and time limits, cancellation, oversized questions, cross-origin posts, unauthenticated access and telemetry without text.

Open before any multi-tenant use: an identity provider with memberships and roles, database-level isolation (roles or row-level security), a distributed turn lease, rate limiting across instances, retention and deletion policy for conversations, and a security review of the provider data flow. Production deployment stays blocked.

## Telemetry

Each turn logs one `copilot.turn` JSON line and stores the same metrics on the assistant message: trace id, prompt version, provider, model, data boundary, status, steps, model calls, attempts, per-tool name/ok/latency/fact count, blocked and repeated calls, limits hit, latency, time to first useful output, model, tool and retrieval time, largest prompt size, tokens, estimated cost, verification counts and abstention. It contains no question, answer, document text or supplier names. Cost is an estimate from configured prices, not an invoice.
