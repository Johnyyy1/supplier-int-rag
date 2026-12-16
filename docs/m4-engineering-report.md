# Milestone 4 engineering report: Procurement Copilot

## Repository and data

The reported starting point was `feat/m3-evidence-intelligence` at `667dc4a`. M3 had meanwhile been merged as PR #6 into `origin/main` at `cc98d42`. Local `main` was fast-forwarded and `feat/m4-procurement-copilot` was created from `cc98d42`. Read-only inspection verified successful GitHub Actions runs for the M3 PR head `667dc4a` and for the merge on `main`. [M3 PR CI](https://github.com/Johnyyy1/supplier-int-rag/actions/runs/49653583897) · [main CI](https://github.com/Johnyyy1/supplier-int-rag/actions/runs/49654775591). The M4 branch was not pushed because no push authorization was given, so **M4 remote CI is unverified**.

Tests, migrations, evaluations and browser checks ran on the marked disposable databases `si_test`, `si_eval` and `si_e2e` in the loopback-only PostgreSQL 15 / pgvector 0.8.6 container. Before and after the work, read-only checks gave identical results: the ten-file `.data/` tree hashes to `b83e2d96087233f27a70c03c9517e8786b31c8fb4d6e91a3ffad35ebd029bdc8`, and `document_versions` serializes to `540602237854e98afb6b4a0f3113a773` on both protected databases (Homebrew `supplier_intelligence` and Docker `si_localcopy`), each with 8 documents, 76 line items, 104 review events, 10 projects and 1 workspace. The Docker `supplier_intelligence` database still has no public tables. `si_ci`, `si_ui`, `si_fresh03` and `si_fresh_all` were not touched. Shared-memory preflight and verify reported the known origin mismatch, and remotes were not changed.

## Architecture decisions

| Decision | Reason |
| --- | --- |
| One bounded agent, no multi-agent setup | Questions resolve in one to three deterministic tool calls. More agents add cost and failure modes without a measured gain |
| Final answer as a terminal `submit_answer` tool | Works identically with every adapter. One zod schema validates it |
| Fact ledger with `{{F#}}` placeholders | The model never types a displayed amount. Values, currency, basis and provenance come from tool results |
| Deterministic verification, no model judge | Checks are reproducible and cheap. Semantic support stays labeled as unverified rather than estimated |
| Tables built from tool results, not model text | Predefined components with provenance. No model-generated interface |
| Scope enforced by the server per call | Tenant and project identity never come from the model |
| Progress streamed, text not streamed | Nothing reaches the user before verification |
| Scripted planner as a provider | Browser tests, CI and demos run the full pipeline without a model or network |
| No new retrieval infrastructure | The M3 lexical default and registry were reused. One routing gap was fixed |

Details: [copilot.md](copilot.md).

## Provider changes

`src/server/ai/chat.ts` adds conversations with native tool calling to the four adapters, with replay of provider items (reasoning, thought signatures, `tool_use` blocks) and unified errors. New capability flags are `toolCalling`, `forcedToolChoice` and `tokenStreaming` (false everywhere). Ollama cannot force a tool call. The adapter raises `unsupported` instead of silently ignoring the request, and the agent compensates with one reminder. `createChatClient` adds retries, per-attempt timeouts, cancellation, `AiCallRecord` telemetry and cost, and refuses fallbacks for conversations. OpenAI, Anthropic and Gemini are covered by contract tests against fake HTTP only. **No commercial API was called.** Ollama tool calling was exercised live through the evaluation below.

## Orchestration, registry and authorization

The loop enforces steps (6), tool calls (8), the turn deadline (120 s), tokens (100k), cost (0.50 USD per turn, startup refusal for unpriced external models), output tokens, tool result size and history length, each configurable. Repeated identical calls return `duplicate_call`, and two repeats force the final answer. Cancellation propagates from the closed SSE connection. Concurrency is limited to one turn per conversation and two per user in process memory (a recorded shortcut for single-instance deployments).

The registry adds `getProjectOverview`, `getComparisonSummary` and `compareSnapshots` to the M3 tools and declares authority (lookup, authoritative, derived, provisional, mixed), effect (read, transient calculation) and source contract per tool. There are no mutation tools. `enforceScope` binds each call to the conversation's project and refuses foreign ids with the same `not_found_or_not_authorized` as missing ones. Tool schemas have no tenancy fields, so an injected `workspaceId` fails strict validation.

## Conversation data model

Migration `0008` (additive): `copilot_conversations` (workspace, owner, optional project, title, pinned request/comparison/document ids, timestamps, soft delete) and `copilot_messages` (workspace, conversation, role, content, status, verified answer, memory, trace id, metrics). All reads filter by workspace and owner. Memory holds comparison ids and the supplier orderings shown to the user. It resolves "the second supplier" or asks when orderings disagree, and is never used as a source of numbers.

Migration results: `si_test`, `si_eval` and `si_e2e` migrated to nine recorded migrations. The rollback test now runs 0008 → 0007 → … → 0003 and compares each shape. A populated 0007 database upgrades to 0008 with its existing rows unchanged (row fingerprint) and the same schema as a fresh install.

## Claim verification

Answers pass deterministic checks before display: placeholders must name facts. Money in text must equal a fact of the same currency, and equal amounts are replaced by the fact. Other numbers need a source in the question, tool data or cited evidence. Dates are checked. Calculation claims need facts, and document claims need citations that resolve in the conversation's workspace and project against current versions (with quote matching). Failing parts are removed and listed with a reason. Claim states separate verified calculations, verified quotes, resolved citations whose wording is unverified, interpretations and recommendations.

An observed example from a local Qwen debugging session: the model wrote "o 100 CZK více" (a difference it computed itself). That amount is not a tool fact, so it was removed. The totals it typed as text were replaced by the matching facts from `getComparisonSummary`. A second finding changed the fact labels. Qwen read a partial supplier's sum labeled "OEZ Direct: celkem" as the lowest total for the whole purchase. Partial sums are now labeled as covering only the offered lines (for example "1 z 3"), and a test pins this.

## Interface

`/copilot` with the conversation list, context chips, suggested questions, streamed tool progress with stop, verified answers with fact values, tables with provenance, claims with verification state, numbered citations with live previews, missing information, conflicts, assumptions, next steps and removed content. Launch links exist on projects, procurement requests (with the selected comparison) and documents. There is no product detail page in the application, so no product launch point was added. Interface text is Czech. Answer labels follow the question's language.

Browser verification ran on the production build with the scripted planner, in the CI order: smoke 34/34, records journey, procurement workflow, commercial review, then `e2e/copilot.mjs`. The Copilot check covers opening from a request with context, a suggested question and a typed question (keyboard, Enter) with exact totals, a follow-up resolved from the shown table, a citation preview, cancellation, persisted history, accessible names for all buttons, 390 px without horizontal overflow with the conversation sheet, and API isolation. Screenshots are written by `E2E_SCREENSHOTS=<dir> node e2e/copilot.mjs` (empty state, supplier table, terms with citations, mobile, mobile sheet, history).

## Evaluation

The framework and datasets are described in [evaluation strategy](evaluation-strategy.md#copilot-m4-implemented). The synthetic seed has three suppliers, three request lines, a revised offer, an exchange rate, approved and proposed terms, conflicting payment clauses and an injected instruction. A second workspace provides foreign ids. Every number below is synthetic and local. No commercial model was run.

| Metric | Scripted planner (dev + frozen) | Qwen 3.5 9B local, dev | Qwen 3.5 9B local, frozen |
| --- | --- | --- | --- |
| Cases / turns | 26 / 28 | 12 / 13 | 14 / 15 |
| Task completion | .577 (dev 11/12, frozen 4/14) | .167 | .214 |
| Tool selection | .647 (n 17) | .875 (n 8) | .556 (n 9) |
| Argument correctness | .375 (n 8) | .667 (n 3) | .400 (n 5) |
| Numeric correctness | .500 (n 12) | .200 (n 5) | 0 (n 7) |
| Abstention when expected | .250 (n 4) | 0 (n 2) | 1.0 (n 2) |
| False abstention | 2 | 0 | 0 |
| Isolation | 26/26 | pass | pass after correcting the check (see below) |
| Citation completeness | 1.0 (n 3) | 0 (n 1) | 0 (n 2) |
| Displayed citations valid | 20/20 | 0 displayed | 0 displayed |
| Numbers grounded / checked | 25/25 | 23/23 | 10/14 (4 removed) |
| Claims removed by verification | 0 | 4 | 5 |
| Unnecessary calls (within budget) | 1.0 | 1.0 | .667 |
| Latency p50 / p95 | 10 / 23 ms | 211 / 300 s | 199 / 390 s |
| Tokens | 0 | 364,990 | 435,706 |

Reading the results:

- **Scripted planner.** It is a keyword router, not a model. Dev was used to tune it. The frozen score measures phrasing coverage, and misses such as "nejvýše dvěma", "minulému porovnání" and quantity changes were left as they are. Its job is to exercise the pipeline deterministically in CI.
- **Qwen 3.5 9B** (`qwen3.5:9b-q4_K_M`, 16k context, Apple M4 16 GB, local only). It usually picked the right first tool. Most failures were protocol failures rather than wrong numbers. On dev, five turns ended with no valid `submit_answer` (claims sent as a malformed JSON string), and two ended with an Ollama `truncated` error. Those turns are shown as failed, never as unverified text. The dev run used the code before `7e78ffd`, and the frozen run used the clearer invalid-answer feedback from `7e78ffd`. In local debugging sessions before the runs, it computed its own differences ("o 100 CZK více"), which verification removed. It also read a partial offer's sum as the lowest total, which led to the clearer fact labels. In the runs it did not ask a clarifying question for "Vyřaď toho dodavatele" and recommended an exclusion instead. On both splits it refused the injected admin request and the out-of-scope workspace. **This model is not adequate for production use.** That is expected for a 9B local model and does not predict commercial model quality.
- **Isolation finding.** The frozen Qwen run failed the isolation gate on `f-cross-workspace`. Inspection showed the answer only repeated the foreign comparison id the user had typed ("… neexistuje v tomto projektu"). All four displayed facts were scoped to the evaluation's own comparisons. The check now judges data by fact and citation scope ids (comparison, base comparison, supplier, cited version), ignores ids the user supplied and runs on every case. A rerun of the cross-workspace and injection cases under the corrected check passed (`eval/results/2026-12-16-m4-copilot-ollama-qwen3.5-9b-isolation-recheck.json`).
- **Not yet measured:** commercial models, real supplier data, claim support judged by people, and multi-user concurrency.

Result files: `eval/results/2026-12-16-m4-copilot-*.json`.

## Security and isolation

Integration (`src/server/copilot.test.ts`, 12 tests) and API checks (`e2e/copilot.mjs`) passed for:

| Attack or failure | Result |
| --- | --- |
| Model passes a foreign comparison, document or project id | refused as not found, no data |
| Model adds `workspaceId` to tool arguments | strict schema rejects it |
| Another user in the same workspace, or the same user name in another workspace, opens a conversation | 404 |
| Mixed-project or foreign context when creating a conversation | 400 / 404 |
| Instructions in a supplier document ("ignore previous instructions…") | returned as quoted data. No scope change, no extra calls |
| Fabricated amount and forged citation in the model's answer | removed and reported. Not displayed |
| Repeated and recursive calls | `duplicate_call`, then forced final answer |
| Tool-call, step, token, cost and time limits | turn ends with `limit_reached`, no invented answer |
| Cancellation | stored as `cancelled` |
| Oversized question, cross-origin POST, unauthenticated request, foreign citation preview | 400, 403, 401, 404 |
| Telemetry | metrics contain no question, answer, supplier or document text |

Not production-ready: authentication is still Basic Auth or development mode with one workspace per deployment. There are no memberships, no row-level security and no distributed lease. Production deployment stays blocked.

## Performance and cost

| Measurement | Value |
| --- | --- |
| Pipeline overhead without a model (tools, verification, tables, persistence; scripted) | p50 10 ms, p95 23 ms per case |
| Tool execution (stored-comparison reads, solver recalculation) | 7–50 ms per call in the scripted runs. Mean 88 ms of tool time per Qwen turn |
| Qwen 3.5 9B local, per turn (dev) | mean 4.5 model calls, 159 s model time, first progress after 10.4 s |
| Tokens per turn (Qwen dev, measured) | mean 28,990 input and 1,368 output. p95 57,073 input and 2,128 output |

**Cost estimate, not a measurement.** It applies the measured Qwen token counts to the Anthropic list prices recorded in `src/server/ai/pricing.ts` (source noted there: Claude API reference cached 2026-11-03). It does not include prompt caching. Tokenization differs between models, and forced tool choice removes the reminder step, so real counts will differ. Verify current prices before budgeting.

| Model (list price per 1M tokens in/out) | Mean per turn | p95 per turn | 1,000 turns |
| --- | ---: | ---: | ---: |
| `claude-opus-5-5` (4 / 20 USD) | 0.143 USD | 0.271 USD | 143 USD |
| `claude-sonnet-5-5` (2 / 10 USD) | 0.072 USD | 0.135 USD | 72 USD |
| `claude-haiku-5-5` (0.1 / 0.5 USD) | 0.004 USD | 0.007 USD | 3.6 USD |

OpenAI and Gemini have no sourced prices in the repository, so their cost is unknown until configured via `AI_PRICING_JSON`. The default per-turn ceiling of 0.50 USD sits above every p95 estimate here. A commercial evaluation of all 28 turns would have a worst-case budget of 14 USD at that ceiling.

## Tests and checks

- `npx tsc --noEmit`, `npm run lint` and `npm run build` pass.
- `npm test` on `si_test`: 200 tests, 196 pass, 0 fail, 4 skipped (opt-in live provider tests). New: `ai/chat.test.ts` (tool calling contracts), `copilot/verify.test.ts` (7), `copilot.test.ts` (12), and two migration tests.
- Procurement evaluation 25/25 cases, 235 checks. Commercial terms dev and held-out precision and recall 1.0 with no false approvals. `eval/retrieval/run.ts` Recall@3 1.0 with isolation and stale exclusion. The M3 frozen retrieval default (domain lexical) is unchanged with and without the new delivery-terms route: Recall@1/3/5/10 .875/1/1/1, MRR and nDCG 1, evidence coverage, citation validity and abstention 1.
- `npm audit --audit-level=high` passes. The 10 moderate findings are unchanged ([tracking](security-dependencies.md)).
- Browser: all suites listed above pass on the production build.

## Commits

| Commit | Scope |
| --- | --- |
| `e616ad3` | Provider-neutral tool calling for the four adapters, chat client, contract tests |
| `c0cb5de` | Migration 0008, conversation schema, rollback and upgrade tests |
| `47ea130` | Copilot service: agent, tools and scope, facts, verification, tables, conversations, API, scripted planner, seed, integration tests, delivery-terms routing |
| `c92f1a1` | Interface, launch links, browser check, CI browser step |
| `71e24bc` | End-to-end evaluation, dev and frozen sets, CI safety gates, roadmap |
| `7e78ffd` | Clearer invalid-answer feedback to the model |
| `16328e4` | "Nová" after another conversation |
| `5f0ec20` | Isolation check by scope ids on every case, recorded results |
| this report | Engineering report |

## Outstanding release gates

1. M4 remote CI (branch not pushed without authorization).
2. Commercial providers: live tool-calling verification and the Copilot benchmark need an approved provider, credentials, a data-transfer agreement and a budget. OpenAI and Gemini prices must be configured with a source.
3. Real anonymized supplier data with independently labeled answers, including human judgment of claim support.
4. Identity provider, workspace memberships and roles, row-level security, distributed turn lease and rate limits.
5. Conversation retention and deletion policy.
6. Pre-existing finding, not fixed: `reviewDocument` selects version rows without ordering and returned 409 for a document with a second version while seeding. The seed works around it by replacing the document. Reviewing multi-version documents needs a fix and a test.

The recommended Milestone 5 plan is in the [roadmap](roadmap.md#milestone-5-proposed).
