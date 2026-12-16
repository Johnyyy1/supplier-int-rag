# Architecture

Supplier Intelligence turns supplier offers (PDF, XLSX, CSV) into verified, source-referenced purchasing data and compares them. Every number a buyer acts on must be reproducible from a cited source cell or an audited human decision.

Status labels used in this document: **Implemented** (in `main` or this branch, tested), **Partial**, **Planned**, **Unverified** (built but not exercised against the real dependency), **Debt** (known shortcut).

Last updated 2026-12-15 on branch `feat/m2.2-commercial-terms-rag`.

## System shape

One Next.js 16 application and one or more Node worker processes, both on PostgreSQL. Originals live in a private S3-compatible bucket or a private local directory. No broker, no separate vector store, no microservices. These are deliberate choices: the queue and the search index both fit in PostgreSQL at current scale, and every extra store would be another place where tenant isolation and consistency have to be proven.

```
browser ── Next.js route handlers (auth, origin check, workspace scoping)
              │ upload → private storage + documents / document_versions / processing_jobs (one transaction)
              ▼
         PostgreSQL ◄──── worker: claim job (FOR UPDATE SKIP LOCKED)
                            parse → table mapping or model citations → validate → persist (one transaction)
                                         │
                                         └─ src/server/ai: provider-neutral model client (Ollama / OpenAI / Anthropic / Gemini)
```

## Three intelligence layers

| Layer | Responsibility | Where | Status |
| --- | --- | --- | --- |
| Deterministic | Parsing, table mapping, number/unit/date parsing, VAT and price-basis derivation, consistency checks, identity rules, procurement eligibility, normalization and exact optimization | `src/server/pipeline/{parse,numbers,units,validate}.ts`, `extract/table.ts`, `src/lib/matching/engine.ts`, `src/lib/procurement/{engine,solver}.ts` | Implemented (procurement engine: M2.1, see [procurement.md](procurement.md)). `src/lib/domain/comparison.ts` remains for demo data only |
| Retrieval | Identifier, lexical and vector search with metadata filters, rank fusion, context assembly | `src/server/retrieval/{products,documents}.ts` | Implemented for product candidates and cited document evidence |
| Generative | Citing cells for free-text and unrecognized layouts, and conversational access over deterministic tools | `src/server/ai`, `extract/prompt.ts`, `src/server/copilot` | Implemented for extraction and the read-only Copilot (M4, [copilot.md](copilot.md)) |

Rules that cut across the layers:

- **The model cites, code reads.** Extraction schemas allow only cell ids or null. Values are always read from the cited cell and parsed deterministically. The model never writes a price, quantity or unit.
- **Deterministic first.** If the table mapper explains every column and row of a line-item table, no model is called for items. The model is the fallback, not the default.
- **No arithmetic in a model.** Money uses exact decimal strings and BigInt arithmetic (`numbers.ts`), stored as `numeric(20,6)`.
- **Unknown stays unknown.** Missing, ambiguous ("1.150") or "na dotaz" values become issues and route the record to review; they are never zero or guessed.
- **Provenance always.** Every field carries `FieldEvidence` (`extracted`, `derived`, `inferred`) with cell id and locator (page/line/bbox, sheet/cell, row/column), independent of the extraction method.

## Data model

Implemented (`src/server/db/schema.ts`, migration `0000`):

| Table | Purpose |
| --- | --- |
| `workspaces`, `projects`, `suppliers` | Tenant and purchasing context. Every table carries `workspace_id`, and every query filters on it |
| `documents`, `document_versions` | Original file metadata, private storage key, content hash, lifecycle timestamps, `current_run_id` |
| `processing_jobs` | PostgreSQL job queue: one active job per version (partial unique index), attempts, backoff, lock owner |
| `extraction_runs` | Parsed representation (`parsed` jsonb), parser/provider/model/prompt/schema versions, `diagnostics` (method, mappings, timings, AI telemetry) |
| `extracted_offers`, `extracted_line_items` | Normalized values with per-field evidence and issues |

On `feat/m2-product-intelligence` (migrations 0001–0005, see [database.md](database.md)):

| Table | Purpose |
| --- | --- |
| `review_events` | Append-only human corrections and approvals per field, with the evidence they were based on |
| `matching_runs` | Matching queue (fair claims, bounded batches, retry and recovery columns) |
| `products`, `supplier_products` | Canonical product, and one supplier's line with normalized attributes and a versioned, price-free representation |
| `match_candidates`, `match_decisions` | Similarity (candidates, channels, classification) is kept apart from equivalence (human or rule decisions with reason and policy) |
| `product_embeddings` | pgvector rows per supplier product and model key, content-hashed |

On `feat/m2.1-procurement-engine` (migration 0006, see [procurement.md](procurement.md)):

| Table | Purpose |
| --- | --- |
| `procurement_requests`, `procurement_request_versions` | Request header and immutable versions (lines, quantities, units, dates, specifications, supplier preferences/exclusions, limits, exchange rates, baselines) |
| `offer_terms` | Append-only reviewer-entered delivery, fees, minimum order value, availability and quantity breaks per offer version |
| `procurement_comparisons` | Stored engine input and result, keyed by request version and input hash (idempotent, never rewritten) |

Migration 0007 adds [commercial terms](commercial-terms.md) and [document retrieval](rag-architecture.md). The worker commits proposals and chunks alongside the run, then optionally indexes vectors. Human decisions are versioned separately. Comparison inputs capture the effective evidence and policy. A failed embedding call leaves the lexical index available. Conversational access remains planned. Typed read-only tool interfaces for it exist (`src/server/procurement/tools.ts`).

## Tenancy and security

- **Implemented:** workspace-scoped queries, with cross-workspace reads answering 404 (integration-tested). Uploads are validated by content (magic bytes, zip directory), and limits are enforced before inflation. Storage keys are UUID-only. Basic Auth single-workspace mode exists for hosted installs, and dev auth is disabled in production builds. Logs carry ids, codes, counts and timings, never document text (the worker logs an allow-listed set of diagnostics).
- **Implemented (M1.2):** document text goes only to the configured extraction provider. A fallback to a different external provider requires `AI_ALLOW_EXTERNAL_FALLBACK=true`. AI telemetry records never contain prompt text.
- **Implemented (M4):** Copilot conversations are filtered by workspace and owner. Tool arguments are bound to the conversation's project by the server, and model-supplied tenancy fails validation. Citation previews are re-authorized per request.
- **Planned:** identity-provider sessions and memberships before multi-tenant commercial use. Row-level security as defense in depth once retrieval queries exist (M3).

## Key decisions

| Decision | Rationale | Revisit when |
| --- | --- | --- |
| PostgreSQL queue instead of a broker | Already required. Atomic commit of results and job state. Covered by concurrency tests | Sustained throughput needs exceed one DB's write capacity |
| Table mapper before the model | Model calls were ~85% of readable-document time. Deterministic mapping matches ground truth exactly on the regression set | — |
| Provider-neutral AI client, fetch-based adapters except Anthropic (official SDK) | No new dependencies. Uniform retry/timeout/telemetry. Provider SDK retries disabled so behavior is the same everywhere | A provider feature needs its SDK (streaming tool use for the copilot) |
| Commercial models never defaulted | Production model choice must come from the benchmark in [evaluation-strategy.md](evaluation-strategy.md) | — |
| pgvector in the same PostgreSQL (implemented for product embeddings) | Authorization, filters and transactions stay in one place. Embeddings are derived data | Measured recall/latency limits at real catalog sizes |
| Exact branch and bound in TypeScript instead of a MILP library | Realistic requests solve exactly in milliseconds; no native dependency or service; exhaustive-enumeration oracle in tests. Interface `Problem → SolverResult` is the seam for HiGHS or similar | Quantity splitting, capacity across lines, or requests where the node limit is hit |
| Node pdf.js parsing, no OCR | Text PDFs parse well enough. OCR quality must be evaluated before scans are accepted | Real supplier corpus shows scanned offers are common |

## Technical debt

| Item | Impact | Plan |
| --- | --- | --- |
| Upload hash index not unique; parallel identical uploads untested | Possible duplicate documents | M2, with an idempotency test |
| CI workflow added but not yet run on GitHub | Local runs of each step pass; the hosted runner is unverified | Push the branch (needs authorization) and fix anything runner-specific |
| Remaining moderate `npm audit` items: exceljs' archiver chain (archiver, glob), uuid, drizzle-kit's esbuild | Not on executed paths: the XLSX export uses exceljs' buffered writer (JSZip), not the archiver-based streaming writer; drizzle-kit is a dev tool. Analysis in [security-dependencies.md](security-dependencies.md) | Replace when exceljs ships updated deps |
| Demo comparison assumes a fixed 21% VAT | Demo projects only; real projects use the M2.1 engine | Remove with the demo data |
| Delivery and fee terms entered by hand | Reviewer effort per offer | Extract them as cited fields, still reviewed |
| Offer header always uses the model | One model call per document, even for fully tabular files | Evaluate deterministic key/value detection for currency and VAT statements |
| `MODULE_TYPELESS_PACKAGE_JSON` warnings when running TS directly | Noise only | Set `"type": "module"` after checking Next/ESLint config compatibility |

## Milestone 3 retrieval and evidence boundary

The server-side retrieval layer resolves query category and recommends scoped tool calls. Structured procurement questions run through the existing deterministic engine. Passage search, versioned citations and review-aware evidence travel together through a bounded context contract. Tool sessions carry workspace identity and any explicit historical grant. SQL applies those boundaries before candidate ranking or source resolution. Retrieved content is untrusted data and cannot change the call plan or permissions. Telemetry carries operational metadata and correlation IDs. See [RAG architecture](rag-architecture.md) and [Milestone 3 findings](m3-engineering-report.md).
