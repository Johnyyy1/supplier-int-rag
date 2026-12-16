# Roadmap

Status as of 2026-12-15. Labels: **Done** (merged or on this branch, verified), **Partial**, **Planned**. The product scope is in [PRD.md](../PRD.md), the system design in [architecture.md](architecture.md). The Czech working notes [baseline-audit.md](baseline-audit.md) and [milestone-2-plan.md](milestone-2-plan.md) are the audit and plan this roadmap builds on.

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

## Milestone 2: human review + product matching (Merged)

Integrates the useful parts of `2307b7c` (migrations 0001–0003 verbatim) and fixes its review findings. Every fix has a PostgreSQL regression test (`src/server/matching.test.ts`).

| # | Finding in `2307b7c` | Fix (verified) |
| --- | --- | --- |
| 1 | A project waiting for extraction starved others | Claim skips such projects; `FOR UPDATE SKIP LOCKED`, fair ordering, bounded batches requeued at the back |
| 2 | Inconsistent lock order, possible deadlock | One order everywhere: matching_runs → supplier_products → products, ascending ids; enqueue is the last write |
| 3 | `GET` took `FOR UPDATE` | Reads are read-only REPEATABLE READ snapshots; a test reads while writers hold locks |
| 4 | Matching computed inside the locking transaction | Compute outside, commit with a sources fingerprint; a change in between discards the result and queues a new run |
| 5, 6 | Decisions lost on reprocess | Review events are append-only and keyed by stable cell identity. They carry forward only while machine value and evidence are unchanged; otherwise the field is reopened. Confirmed product links survive identical evidence, and changed identity goes back to review |

- **Review workflow:** a review queue in the document view with per-field correction, approval and history ("Schváleno dříve, zdroj beze změny"). Decimal commas are accepted. Values the pipeline inferred (price basis, VAT) are never bulk-approved.
- **Canonical product model:** `products` (canonical identity) and `supplier_products` (one supplier's line, versioned price-free representation). `match_decisions` records human decisions. `match_candidates` records similarity, which is never itself treated as equivalence.
- **Layered matching (`identity@2026-12-13.3`):** identifiers (GTIN check digit, manufacturer + MPN) → normalization → attribute rules → lexical (`pg_trgm`) → semantic (pgvector, opt-in) → evidence classification (verified / needs review / incompatible, complete linkage) → human review. Each candidate shows its channels, attribute comparisons and explanation.
- **UI:** a matching section in the project view with a decision dialog (reason required) and incompatible candidates collapsed. Checked at desktop and 390 px.
- **Evaluation:** see [evaluation-strategy.md](evaluation-strategy.md#matching). Held-out: no false links, auto-link precision 1.0, pair recall 0.18; the rest goes to review.

**Not done / limits (after the M2.1 cycle):** provisional product names are the first member's description. Category rules exist only for cables and breakers, now as an extensible `CATEGORY_POLICIES` table; other products use generic attributes. The labelled set is small and synthetic. Resolved in M2.1: item cards show the human review state; inferred price basis / VAT basis can be confirmed once per assumption group and then bulk-approved; leading-zero and shortened-manufacturer variants go to review instead of a hard conflict (policy `.3`).

## Milestone 2.1: procurement decision engine (Merged)

Details: [procurement.md](procurement.md).

- **Requests:** versioned procurement requests per project (create, edit as new version, duplicate, archive/restore) with lines bound to canonical products, quantities, units, required dates, specifications, supplier preferences/exclusions, supplier limit, documented exchange rates and savings baselines.
- **Commercial terms:** reviewer-entered delivery fee, free-delivery threshold, order fee, MOV, availability and quantity breaks per offer, append-only with source note. Unknown is explicit and never zero.
- **Engine:** eligibility with explicit exclusion reasons (confirmed match, approval, validity, units, packaging, MOQ, currency rate, specs, dates, availability); exact decimal normalization; product- and supplier-level comparison; exact branch-and-bound optimization with honest statuses; scenarios (lowest, single, max two, preferred, without excluded); savings against explicit baselines only.
- **Reproducibility:** stored input snapshot + input hash; idempotent reruns; stale flag instead of silent change.
- **UI:** procurement section on the project page, request builder and comparison workspace (`/procurement/[id]`), checked in a real browser on desktop and 390 px (`e2e/procurement.mjs`).
- **Export:** 8-sheet XLSX reconciled exactly with stored results; no formulas; formula-injection guard.
- **Copilot preparation:** typed read-only tools over the engine and stored comparisons.
- **Evaluation:** synthetic, hand-computed dataset (25 cases, 235 checks, all pass), solver oracle and property tests. **No empirical evaluation yet** ([protocol](procurement-evaluation-protocol.md)).

## Milestone 2.2 — commercial terms and document retrieval (implemented locally)

Cited extraction, decision history, conflict handling and comparison explanations are in [commercial terms](commercial-terms.md). Document passages, evidence selection and context assembly are implemented. The branch is unpushed. Remote CI, authorized real-offer evaluation on 300–500 lines and production model selection remain open.

## Milestone 3: advanced retrieval and evidence (Implemented locally, release gates open)

**Done on this branch:**
- pgvector migration with extension checks ([database.md](database.md)).
- An embedding client independent of the generative models (Ollama, OpenAI, Gemini, mock).
- Per-model, content-hashed, idempotent indexing.
- Identifier + `pg_trgm` + exact-KNN retrieval with RRF, filtered by workspace inside SQL.

On the labelled set the vector channel did **not** beat lexical, so it is off unless `AI_EMBEDDINGS_*` is configured.

**Still planned:**
- Independent review-event search and copilot integration.
- An HNSW index once volume needs it.
- Choosing an embedding model on real data. Paid providers are not evaluated.
- The local PostgreSQL 15.20 (Homebrew) still has no pgvector. Development and CI use the Docker image.

## Milestone 4: procurement copilot (Implemented locally, release gates open)

**Done on `feat/m4-procurement-copilot`** ([design](copilot.md), [report](m4-engineering-report.md)):
- Provider-neutral tool calling for OpenAI, Anthropic, Gemini and Ollama, with explicit capability flags. Ollama cannot force a tool call and the adapter says so.
- A bounded single agent: step, tool-call, token, cost, time and output limits, repeated-call detection, cancellation and progress streaming.
- A typed tool registry over the deterministic engine and retrieval, bound to the session's workspace and the conversation's project.
- A fact ledger and deterministic answer verification: amounts are rendered from tool results, unsupported numbers and invalid citations are removed and reported.
- Persistent, owner-scoped conversations (migration 0008) with ordinal follow-up resolution or clarification.
- The `/copilot` interface with context, tables, citations with live previews and uncertainty states, launched from projects, requests and documents.
- An end-to-end evaluation with dev and frozen sets, safety gates in CI, and a browser check.

**Release gates still open:** remote CI for M4, live verification and benchmarking of a commercial provider (needs approval, credentials, data-transfer terms and budget), answer evaluation on real anonymized data, identity provider with memberships, database-level isolation, and a distributed turn lease. Production deployment stays blocked.

## Cross-cutting before a paying pilot

- Identity provider, memberships and session management (Basic Auth is single-workspace only).
- CI with PostgreSQL running typecheck, lint, tests and deterministic evaluations. M2.2 CI is green. M3 remote CI remains unverified.
- An anonymized real supplier corpus with independent ground truth (the current 23 items are generated and were seen during development).
- An OCR decision backed by measurement on real scans. Until then scans stay `ocr_required`.
- Data-processing terms for every external AI provider before any real document is sent.

### Milestone 3 update

Bilingual query routing, lexical retrieval, version-specific evidence and citation checks, a typed read-only registry and synthetic performance measurement are implemented locally. The frozen synthetic set supports the lexical default. Remotely verified M2.2 CI is green. M3 remote CI, real-data retrieval and commercial model comparisons remain separate gates. See [the engineering report](m3-engineering-report.md).

### Milestone 5.1: production readiness (implemented locally, release gates open)

Sessions, workspaces, memberships, invitations and roles; PostgreSQL row-level security with a restricted app role; cross-instance Copilot leases with idempotent replay; rate and queue limits; security headers, readiness probes, restore drill and storage migration tool; budget-bounded paid benchmark harness. Not deployed, not pushed, no paid evaluation run. Status and gates: [M5.1 engineering report](m5.1-engineering-report.md).

### Milestone 5.1.1: financial safety and benchmark readiness (implemented locally)

Financial claim semantics on every displayed amount; deterministic question-to-result verification; possible-conflict warnings for unreviewed commercial terms; four Copilot safety gates enforced in CI; a frozen holdout set; a hard per-turn cost bound and a locked budget ledger; membership re-checked before a running turn answers; production `script-src`/`connect-src` CSP; a security review handoff. The scripted planner passes all safety gates on 45 synthetic cases. Not pushed, no paid run, no independent review. See [the M5.1.1 engineering report](m5.1.1-engineering-report.md).

### Milestone 5 (original proposal)

1. Identity and tenancy: identity provider sessions, workspace memberships and roles, PostgreSQL row-level security as defense in depth, a database lease for concurrent turns and cross-instance rate limits.
2. Provider selection: with approval and a budget, run `eval/copilot/run.ts --provider env --allow-external` for one or two commercial models. Choose the model by tool-selection, argument and abstention scores against cost and latency, not by name.
3. Real-data evaluation: an anonymized supplier corpus with independently labeled answers, including claim support judged by people, before any pilot.
4. Copilot reach: product pages (there is no product detail page yet), confirmed hand-offs to existing review actions ("propose", a person confirms), and saved scenarios as explicit user actions.
5. Operations: conversation retention and deletion policy, telemetry dashboards from the `copilot.turn` events, alerting on citation failures and limit hits.
