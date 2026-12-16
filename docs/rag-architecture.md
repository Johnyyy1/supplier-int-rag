# Retrieval architecture

**Status (2026-12-15, branch `feat/m2.2-commercial-terms-rag`):**
- **Implemented and tested:** product retrieval for matching candidates in `src/server/retrieval/products.ts`:
  - identifier, `pg_trgm` and pgvector exact KNN channels, RRF fusion, workspace filter inside SQL;
  - the `product_embeddings` table and the embedding client `src/server/ai/embeddings.ts`.
- **Implemented** document passages and commercial evidence in `src/server/retrieval/documents.ts`.
- **Planned** standalone review events as units for the copilot (M4), and HNSW.

Sections below say which part is which.

## Purpose

1. **Matching candidates (M2/M3):** find catalog or offer items that could be the same product as a requested item. Retrieval only *proposes* candidates. Equivalence is decided by identifier and attribute rules plus human review, never by a similarity score.
2. **Copilot context (M4):** find the offers, line items, review events and document passages that answer a question within one workspace or project.

## Principles

- **Same database.** Retrieval indexes live in PostgreSQL next to the data they index. Workspace filters, transactions and deletion then work the same way as everywhere else. A separate vector store would need its own tenant isolation and its own consistency with deletes.
- **Structured first.** Most procurement questions are structured (which supplier is cheapest for X), and SQL over extracted data plus the comparison engine answers them. Retrieval is for finding *which* records are relevant, not for computing answers.
- **Exact identifiers beat similarity.** EAN/GTIN, manufacturer part numbers and supplier codes are matched exactly (after normalization) and ranked above anything fuzzy.
- **Derived and rebuildable.** Chunks and embeddings are derived from stored runs and can be dropped and rebuilt. Every row records its source run, chunker version and embedding model.

## Indexed units

| Unit | Source | Text | Metadata |
| --- | --- | --- | --- |
| Line item | `extracted_line_items` of the current run | Description, manufacturer, codes, unit | workspace, project, supplier, document version, run, row locator, currency, review state |
| Document passage | `extraction_runs.parsed` rows | ~10–20 consecutive rows, never crossing a page or sheet | Same, plus page/sheet and row range |
| Review event (M4) | `review_events` | Reason text | Same, plus author and time |

Line items are the main unit. Passages cover the context that sits outside tables, such as delivery and payment terms.

## Retrieval channels

| Channel | Mechanism | Available locally |
| --- | --- | --- |
| Identifier | Normalized exact match on GTIN (check digit validated), manufacturer + part number, supplier code; btree indexes | yes |
| Lexical | `unaccent` + lowercase. Then `pg_trgm` similarity for short codes and descriptions, and `tsvector` (simple config, since Czech has no built-in stemmer) for longer text | yes (`pg_trgm` 1.6, `unaccent` 1.1) |
| Vector | `pgvector`, cosine distance, exact KNN (no ANN index yet), only against vectors of the same model key | yes on the Docker/CI image `pgvector/pgvector:0.8.6-pg15`; **not** on the local Homebrew PostgreSQL 15.20 |

Every channel query filters on `workspace_id` (and project when given) **inside the SQL**, before ranking. It is not a post-filter, so a top-k list can never be filled with foreign rows and then emptied.

**Fusion.** Reciprocal rank fusion (k = 60) over the lexical and vector lists. Identifier hits are placed first and are not fused. Fusion weights and k are set by the evaluation below, not by intuition.

**Reranking.** Not planned by default. It is only added if the retrieval eval shows a recall gain at the candidate cutoff worth its latency and cost. It uses the `reranking` workload, so it is configured like any other model.

## Embeddings

- **Implemented:** `src/server/ai/embeddings.ts`, separate from the generative client.
  - Adapters for Ollama, OpenAI, Gemini and a deterministic mock.
  - Anthropic is refused because it has no embeddings API.
  - Batching, per-attempt timeout, retries, cancellation and telemetry per call.
  - A dimension check: a provider returning another size fails as a configuration error.
  - `AI_EMBEDDINGS_FALLBACK` is refused, since another model's vectors are not comparable.
- Each row stores a model key `provider:model:dimensions[:version]`, plus `dimensions`, `input_hash` and `embedded_at`. A `CHECK` ties the vector length to `dimensions`. Several models can coexist; queries filter on one model key, so vectors are never mixed.
- Representation text (`representation()` in `src/lib/matching/engine.ts`) is versioned and holds description, manufacturer, part number, GTIN and category. It **never** holds prices or commercial terms.
- If embedding fails during matching, the run continues without the semantic channel and records why in its diagnostics.
- The OpenAI and Gemini adapters are contract-tested with a fake `fetch` only. No paid call was made.
- **Data boundary.** Embedding document text with an external provider sends that text out. This follows the same authorization as extraction: it is configured explicitly and recorded per call. A local embedding model is the default for development.
- The model is chosen by the retrieval benchmark (Czech technical text, codes, units), not by default.

## Context assembly

The M4 Copilot uses this contract through `retrieveCommercialEvidence` and `searchSupplierDocuments` (lexical default). A question about delivery conditions ("dodací podmínky", "delivery terms") now routes to delivery fee, free-delivery threshold, lead time and delivery date together. On the M3 frozen set the default domain policy is unchanged with and without this route (Recall@1/3/5/10 .875/1/1/1, two runs each). The baseline policy row varies between runs because of tie ordering on newly seeded ids. See [copilot.md](copilot.md).

- Retrieved rows are rendered with their ids and source locators. The copilot must cite them.
- A token budget per answer. Items are ranked first, then passages. Rows from the same document are kept together so units and currencies are not separated from their table.
- Numeric questions are answered by calling the comparison engine (tool use), not by reading numbers out of context.
- Content is untrusted. Supplier documents are data. Instructions inside them are never followed. Prompts mark document text as quoted data, and the copilot has no write tools.

## Document retrieval in migration 0007

`buildRepresentation` groups parsed rows by section. Table chunks repeat headers, keep rows whole and retain cell locators. Paragraph exceptions travel with the preceding text. Key-value lines retain labels. `storeRunArtifacts` commits chunks with proposals. Stored hashes key vectors per workspace and model. `chunkIndexStatus` counts distinct visible hashes. `indexChunkEmbeddings` selects missing hashes in batches, commits each batch and reports counts and elapsed time. The worker logs no passage text on failure.

`searchChunks` filters in PostgreSQL before ranking. Every channel requires workspace, a visible document, latest version and current run. Optional filters cover project, supplier, document, version, kind, term type, review status and inclusive validity date. The last three must match the same cited term. The SQL applies corrected validity only when the latest decision matches the basis.

Exact normalized identifiers lead. Lexical search uses up to 32 ASCII alphanumeric tokens after diacritic folding, OR prefix queries with the simple dictionary and `ts_rank_cd`. It has no Czech stemming. Semantic search uses exact cosine distance within model and dimension. Hybrid ranking adds 1/(60 + rank) per lexical or semantic channel. Missing embeddings leave lexical and identifier search usable.

`retrieveEvidence` maps Czech and English keywords to term types. Pass explicit scope filters and a validity date when applicable. Structured evidence includes approved or corrected terms separately from proposed or changed ones, overlapping rule disagreements, missing types and ranked passages. Rule differences are potential contradictions for a reviewer. Procurement decisions use the engine. `assembleContext` emits source IDs, quoted data, status and contradictions within a character budget. It deduplicates passage hashes and keeps selected chunks of a section together. Missing facts, conflicts or omitted sections can make evidence insufficient. This is a server library. No chat UI or answer model is connected.

## Evaluation

See [evaluation-strategy.md](evaluation-strategy.md#retrieval). Gate for M3:
- Recall@10 of the correct candidate on a labeled set. Measured 2026-12-13 on the synthetic held-out split: 1.0 with lexical and with lexical+semantic, and 0.5 with identifiers alone. See [evaluation-strategy.md](evaluation-strategy.md#matching).
- Zero cross-workspace results in an adversarial test with two workspaces holding the same products.
- Lexical-only results are reported next to hybrid, so the vector channel has to earn its cost.

## Open questions (unverified)

- Whether the hosting target offers pgvector (most managed PostgreSQL services do; it needs checking for the chosen one).
- Whether vectors add recall over identifier + trigram for this domain. On the small synthetic set they did not: same Recall@5/10, R@1 equal or lower, and about 30 ms/line extra locally. Re-test on real catalog data before enabling by default.
- The volume per workspace. It decides whether HNSW is needed or exact search is enough.

## Milestone 3 evidence pipeline

The active retrieval path is documented here. Older sections describe the M2 and M2.2 foundations retained by M3.

1. `understandQuery` preserves the original question, recognizes eight Czech and English use cases and returns an ordered tool plan. Quantities, currency and identifiers remain in the original text. The application supplies resolved IDs and scenario arguments. A ranking question requires the deterministic comparison or scenario engine. A mixed question also requests reviewed terms and document evidence.
2. `searchChunks` adds domain query expansion over the existing PostgreSQL search vector. Bounded folded tokens match Czech prefixes. Bilingual topic aliases recover terms omitted by word overlap. Topic and exact numeric signals contribute within the lexical rank. An explicit part number uses a constrained exact channel, keeping leading zeros. There is a baseline lexical policy for controlled comparison. Vector search requires an explicit embedder and remains an optional, model-key-filtered channel. Hybrid mode reuses reciprocal rank fusion. There is no separate reranker.
3. Visibility joins require workspace, a live document, the selected version and that version's current run. Latest is the default. Historical reads require an explicit version ID and a server-supplied grant for that version. A caller cannot grant access through document content or tool arguments. Superseded runs within a version remain excluded. Matching and catalog lookup guard against stale source references after deletion, while comparison snapshots retain their historical data.
4. `retrieveEvidence` provides reviewed terms and provisional proposals alongside original passages. It checks term predicates against one cited effective term, bounds the term candidate set and reports overflow. Conflicts are potential disagreements based on overlapping scope and validity. The procurement engine remains authoritative for applying terms.
5. `buildContext` reserves space within caller-supplied model limits and estimates tokens conservatively from serialized UTF-8 bytes. It preserves table chunks and groups passages by run, section and heading with atomic budget decisions. Potentially conflicting reviewed facts are packed together. Source deduplication retains distinct document versions and locators. A response carries missing evidence, conflicts, omissions and budget metrics outside the serialized text. Adjacent expansion stays off by default. Trusted callers can enable it for commercial evidence, with both passages subject to the same atomic section budget.
6. `resolveCitation` validates typed passage, term and calculation snapshot references. Passages resolve through the stored original parser rows and locators, with optional row, cell, character span and quote checks. Term references bind version, proposal ID and effective review revision. Comparison references resolve to a line in an immutable scoped snapshot. Quote matching tolerates whitespace variation. Relevance and support remain uncertain until a claim verifier assesses them.
7. `runCopilotTool` dispatches strict inputs from a trusted session and validates outputs with Zod. It exposes the existing six procurement tools and adds document search, commercial evidence, citation verification, supplier and canonical product lookups, and comparison history. Retrieval DB statements have a two-second timeout in a read-only repeatable-read transaction. Registry outputs are size-limited. Scenario calculations reuse the deterministic solver and support bounded explicit quantity overrides on stored inputs. Recalculations carry no new persisted snapshot ID. Telemetry can be injected by the caller and carries operation and correlation IDs, query category, index version, candidate counts, timings, fallback, and validation status without question or passage text.

Document retrieval uses PostgreSQL tenant predicates on every path. The current authentication implementation supports a single configured workspace per installation. Membership-managed multi-tenancy and database role or RLS isolation remain release gates. Matching retains a catalog row's latest stored provenance, so stale provenance can temporarily suppress an identity that still has another valid offer until matching refreshes it. Historical commercial terms use the version's current review overlay, without an as-of review reconstruction. Stored procurement snapshots provide immutable historical calculations.

See [Milestone 3 engineering report](m3-engineering-report.md) for scores, thresholds and outstanding evidence.
