# Roadmap

Status as of 2026-12-13. Labels: **Done** (merged or on this branch, verified), **Partial**, **Planned**. The product scope is in [PRD.md](../PRD.md), the system design in [architecture.md](architecture.md). The Czech working notes [baseline-audit.md](baseline-audit.md) and [milestone-2-plan.md](milestone-2-plan.md) are the audit and plan this roadmap builds on.

**Processing target.** The PRD sets a target of processing a typical test bundle within two minutes in a defined test environment (PRD.md success metrics and non-functional requirements). This has **not** been measured in production. The only measurements are on local development hardware (Apple M4, 16 GB, Ollama 9B): 10–18 s per readable regression document with table mapping, 93–106 s without. They say nothing about production latency, which depends on the chosen provider, document sizes and worker concurrency.

## Milestone 1: document ingestion (Done, merged in #1)

Upload, private storage, PostgreSQL queue, PDF/XLSX/CSV parsing, cited extraction, deterministic validation, provenance UI, Basic Auth single workspace. See [ingestion-pipeline.md](ingestion-pipeline.md).

## Milestone 1.1: security, stability, deterministic extraction (Done, this branch)

| Item | Result |
| --- | --- |
| Next.js advisories (7 for ≤16.4.4) | Upgraded to 16.4.6, pinned exactly. `npm audit`: 0 high/critical; 10 moderate accepted (see [architecture.md](architecture.md#technical-debt)) |
| `unzipper` advisory, `cross-spawn` critical | `overrides` to 0.12.5; lockfile fix to 7.1.2 |
| Dev hydration error and mobile timeout from the baseline audit | **Not reproduced** on 16.4.6 (warm and cold dev, desktop/collapsed/mobile across 5 routes). Not claimed fixed |
| Dev warnings: `searchParams` outside Suspense on `/projects`, `scroll-behavior` | Fixed; zero occurrences in the dev log afterwards |
| Sidebar e2e failing under `next dev` | Next dev indicator intercepted the click; hidden in the test |
| Deterministic line-item extraction | `extract/table.ts`; model only for unrecognized layouts. 23/23 on the regression set without any model; readable documents 6–10× faster locally |
| e2e against an authenticated production build | Smoke, records and sidebar take optional Basic Auth credentials |

## Milestone 1.2: provider-neutral AI infrastructure (Done, this branch)

Ollama, OpenAI, Anthropic and Gemini adapters behind one client: per-workload config, capabilities, normalized errors, retries with Retry-After, cancellation, explicit fallback policy, data-boundary tracking, telemetry and cost per call, opt-in live tests. See [ai-infrastructure.md](ai-infrastructure.md). Commercial adapters are contract-tested, not live-verified.

**Acceptance still open:** choose a production extraction model with the benchmark protocol in [evaluation-strategy.md](evaluation-strategy.md#model-selection-protocol). This needs authorization and a budget for paid calls.

## Milestone 2: human review + product matching (Partial: implemented on `2307b7c`, not integrated)

Commit `2307b7c` (a child of an earlier commit, not on `main`) implements review events with optimistic revisions, versioned deterministic matching (`electrical-identity@2026-11-03.1`: GTIN check digits, identifier and lexical candidate retrieval, cable and breaker attribute rules, complete-linkage groups) and matching review. Its migrations 0001–0003 are already applied to the local development database.

Problems found in review, to fix during integration:

| # | Finding | Fix |
| --- | --- | --- |
| 1 | `processMatchingJob` re-picks the oldest queued run while its project has documents in processing, which starves other projects | Skip such projects in the claim query (`NOT EXISTS` active document) instead of returning early |
| 2 | Lock order differs: job runs → project → versions vs. review project → versions → runs. Possible deadlock | One order everywhere: project → versions → runs |
| 3 | `getMatching` (a GET) takes `FOR UPDATE` on all versions | Plain snapshot read; locks only in writers |
| 4 | Matching is computed inside the locking transaction | Compute outside, then commit with a sources-fingerprint check (already present) |
| 5 | Decisions reference per-run item ids, so they are lost on reprocess | Key decisions by a stable item identity (document version + source row locator + identifier) and carry them forward when it is unchanged; report the rest as needing review |
| 6 | `completeJob` forces `needs_review` and pins `currentRunId` once any review exists | Keep the new run current when the reviewed fields are unchanged; otherwise review on the new run |
| 7 | Its own `extract/table.ts` and `process.ts` changes | Drop; use this branch's versions |
| 8 | Hard-coded unit and currency lists in review validation | Reuse `units.ts` and the schema's currency list |
| 9 | Attribute rules only for cables and breakers | Acceptable for the pilot category; extend with evaluation data |

Integration order:
1. Rebase the `2307b7c` content onto this branch without its duplicates.
2. Reuse its migration SQL and journal entries verbatim, because the local DB already has them. New migrations get later `when` values.
3. Fix 1–6.
4. Run its tests (60), eval/independent and eval/matching, then `si_m11`-style checks on a copy of the real DB.

**Matching rules that stay:** product equivalence needs identifier or rule evidence. An embedding or LLM similarity score alone never establishes it (it may only propose candidates or explain). Every match records policy version, evidence and the human decision.

## Milestone 2.1: structured requests and comparison of real offers (Planned)

- Structured procurement request: required items, quantities, units, target delivery, allowed substitutions. Entered or imported from XLSX/CSV. Versioned.
- Comparison engine over extracted offers and confirmed matches. It reuses the decimal arithmetic in `numbers.ts` and replaces the demo engine's fixed 21% VAT with the offer's stated VAT treatment. Unit conversion only where `units.ts` defines it; otherwise "not comparable".
- Every compared number links to the offer cell or review event behind it. Missing prices stay missing, never zero.
- Export to XLSX/CSV with provenance columns.
- **Acceptance:** golden comparisons computed by hand for the regression corpus; no model involvement in any figure.

## Milestone 3: hybrid retrieval (Planned)

Identifier, lexical and vector retrieval in PostgreSQL with workspace filters and rank fusion, used for matching candidates and later the copilot. Design and evaluation: [rag-architecture.md](rag-architecture.md). Prerequisite: pgvector on the database server; it is **not installed** locally (PostgreSQL 15.20 has `pg_trgm` 1.6 and `unaccent` 1.1).

## Milestone 4: procurement copilot (Planned)

Conversational access to a project's offers, matches and comparisons.
- Answers cite source cells or review events.
- Numbers come from tool calls into the deterministic comparison engine, never from the model.
- The copilot cannot change data. Every proposed change becomes a review action a human confirms.
- It retrieves only within the user's workspace.

It needs M2.1 (the facts) and M3 (retrieval). Evaluation: answer faithfulness against cited sources, refusal when data is missing, no numeric claims without a tool result.

## Cross-cutting before a paying pilot

- Identity provider, memberships and session management (Basic Auth is single-workspace only).
- CI with PostgreSQL running typecheck, lint, tests and the deterministic evals.
- An anonymized real supplier corpus with independent ground truth (the current 23 items are generated and were seen during development).
- An OCR decision backed by measurement on real scans. Until then scans stay `ocr_required`.
- Data-processing terms for every external AI provider before any real document is sent.
