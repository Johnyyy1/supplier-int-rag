# Retrieval architecture (Milestone 3, planned)

**Status: design only. Nothing in this document is implemented.** The only retrieval code today is the in-memory identifier and lexical candidate index in the unmerged matching engine (`2307b7c`, `src/lib/matching/engine.ts`). This design reuses that code's ideas and moves them into PostgreSQL.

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
| Vector | `pgvector` column with HNSW index, cosine distance | **no**: the extension is not installed on the local PostgreSQL 15.20 |

Every channel query filters on `workspace_id` (and project when given) **inside the SQL**, before ranking. It is not a post-filter, so a top-k list can never be filled with foreign rows and then emptied.

**Fusion.** Reciprocal rank fusion (k = 60) over the lexical and vector lists. Identifier hits are placed first and are not fused. Fusion weights and k are set by the evaluation below, not by intuition.

**Reranking.** Not planned by default. It is only added if the retrieval eval shows a recall gain at the candidate cutoff worth its latency and cost. It uses the `reranking` workload, so it is configured like any other model.

## Embeddings

- Through the `embeddings` workload in `src/server/ai`. The capability check already refuses providers without an embeddings API (Anthropic), and nothing is emulated.
- The embedding call is not implemented yet: `createModelClient` refuses the workload. M3 adds an `embed()` path with the same retry, timeout, telemetry and data-boundary handling.
- Every embedding row stores `model`, `dimensions`, `input_hash` and `embedded_at`. Changing the model means a new column or table and a backfill. Vectors from different models are never mixed in one index.
- **Data boundary.** Embedding document text with an external provider sends that text out. This follows the same authorization as extraction: it is configured explicitly and recorded per call. A local embedding model is the default for development.
- The model is chosen by the retrieval benchmark (Czech technical text, codes, units), not by default.

## Context assembly (M4)

- Retrieved rows are rendered with their ids and source locators. The copilot must cite them.
- A token budget per answer. Items are ranked first, then passages. Rows from the same document are kept together so units and currencies are not separated from their table.
- Numeric questions are answered by calling the comparison engine (tool use), not by reading numbers out of context.
- Content is untrusted. Supplier documents are data. Instructions inside them are never followed. Prompts mark document text as quoted data, and the copilot has no write tools.

## Schema sketch (not migrated)

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- available
CREATE EXTENSION IF NOT EXISTS unaccent;  -- available
CREATE EXTENSION IF NOT EXISTS vector;    -- needs pgvector on the server

CREATE TABLE retrieval_units (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  project_id uuid REFERENCES projects(id),
  run_id uuid NOT NULL REFERENCES extraction_runs(id) ON DELETE CASCADE,
  kind text NOT NULL,                      -- line_item | passage | review_event
  source_ref jsonb NOT NULL,               -- item id or row range + locator
  text text NOT NULL,
  normalized text NOT NULL,                -- unaccent(lower(text))
  identifiers text[] NOT NULL DEFAULT '{}',
  chunker_version text NOT NULL
);
CREATE INDEX ON retrieval_units (workspace_id, kind);
CREATE INDEX ON retrieval_units USING gin (normalized gin_trgm_ops);
CREATE INDEX ON retrieval_units USING gin (identifiers);

CREATE TABLE retrieval_embeddings (
  unit_id uuid REFERENCES retrieval_units(id) ON DELETE CASCADE,
  model text NOT NULL,
  embedding vector(1024),                  -- dimension fixed per model
  input_hash text NOT NULL,
  PRIMARY KEY (unit_id, model)
);
```

Units are written in the same transaction that makes a run current, so the index never points at a superseded run. Embeddings are filled asynchronously by a queue job, and the lexical and identifier channels work before they exist.

## Evaluation

See [evaluation-strategy.md](evaluation-strategy.md#retrieval). Gate for M3:
- Recall@10 of the correct candidate on a labeled set is at least the current in-memory engine's (10/10 on its synthetic set; a larger real set is needed).
- Zero cross-workspace results in an adversarial test with two workspaces holding the same products.
- Lexical-only results are reported next to hybrid, so the vector channel has to earn its cost.

## Open questions (unverified)

- Whether the hosting target offers pgvector (most managed PostgreSQL services do; it needs checking for the chosen one).
- Whether vectors add recall over identifier + trigram for this domain. Product descriptions are short and code-heavy, so they might not.
- The volume per workspace. It decides whether HNSW is needed or exact search is enough.
