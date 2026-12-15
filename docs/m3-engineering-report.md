# Milestone 3 engineering report

## Repository and data

The feature branch `feat/m3-evidence-intelligence` starts at M2.2 `138e72b`. Remote main `32688f4` is its merge base and all 13 M2.2 commits descend from it. Local main was 36 commits behind remote main. The M2.2 engineering report ends its commit table at `37361f7` because `138e72b` adds the handoff's reported verification. Read-only inspection verified successful GitHub Actions runs for remote main and for M2.2 PR #5 at the exact starting HEAD. M3 remote CI remains unverified. No M3 branch was pushed. [Main CI](https://github.com/Johnyyy1/supplier-int-rag/actions/runs/49144443462) · [M2.2 CI](https://github.com/Johnyyy1/supplier-int-rag/actions/runs/49648575311)

The PostgreSQL tests, migrations, backfill, browser seeds and generated scale corpora ran on disposable databases in a fresh loopback-only PostgreSQL 15/pgvector 0.8.6 container. The four M2.2 scratch-database migration tests passed there. M3 uses existing tables and indexes, with no schema migration. The two protected copies of `document_versions` each contain eight rows and independently serialize to `540602237854e98afb6b4a0f3113a773` using the UTC row-text procedure documented in M2.2. The handoff's `0b1fb9748636634b2023f08480aebf7f` remains unreconciled at the serialization level because its query is unavailable. The sorted file hash listing for the ten-file `.data/` tree reproduced `b83e2d96087233f27a70c03c9517e8786b31c8fb4d6e91a3ffad35ebd029bdc8`. Protected databases received only read-only verification and protected files received only reads. Shared memory preflight and verify reported the existing origin identity mismatch.

## Retrieval decisions

The original 16-query benchmark reproduced Recall@3 of .6875 for lexical, .6563 for vector and .7813 for hybrid. Every missed passage was present in the index. The partial hits and misses reflect bilingual vocabulary, semantic ranking failures and lexical noise. The first intervention expanded candidate coverage with bilingual commercial terms and inflected prefix anchors, removed common function words, and gave the lexical rank bounded topic and numeric signals. It kept the exact identifier channel and added explicit manufacturer-part lookup for plain numeric identifiers, including leading zeros. On this regression set, the updated lexical and hybrid paths both reached 1.0 Recall@3. The updated lexical mean was 2.26 ms in the comparison run. [Baseline failures and reproduction](m3-retrieval-baseline.md)

On the original fixture, a PostgreSQL strict word trigram scan with a 0.15 score floor reached .6875 Recall@3 and .7500 MRR at rank 3. It recovered no extra gold and was evaluated only on 12 passages. Existing product matching still uses trigram similarity; document retrieval keeps the indexed lexical path. The current text normalization covers curated Czech commercial word families. A full Czech Hunspell setup would add dictionary files, platform compatibility and separate index evaluation. General inflection, misspellings and supplier jargon need independent real-data labels. [PostgreSQL dictionaries](https://www.postgresql.org/docs/15/textsearch-dictionaries.html) · [PostgreSQL trigram search](https://www.postgresql.org/docs/15/pgtrgm.html)

The frozen fixture contains 20 independently written synthetic queries and 14 authored synthetic passages. A replacement current passage and obsolete runs exercise version access. The dataset was committed before implementation and remained unchanged. Counts are two queries per category. Equal-score candidates use stable database IDs within a corpus, and newly seeded IDs can change tie order between runs. The vector configurations used local Qwen3 0.6B embeddings at 1024 dimensions and made zero paid calls. These results drive the local lexical default and make no provider selection.

| Configuration | R@1 | R@3 | R@5 | R@10 | P@1 / 3 / 5 / 10 | MRR@10 | nDCG@10 | p50 / p95 ms | Avg. context token estimate |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: |
| M2.2 exact + lexical | .719 | .781 | .812 | .812 | .650 / .250 / .160 / .080 | .825 | .803 | 2.65 / 5.40 | 1,127 |
| Domain exact + lexical | .875 | 1.000 | 1.000 | 1.000 | .800 / .333 / .200 / .100 | 1.000 | 1.000 | 2.39 / 3.59 | 919 |
| Exact vector | .500 | .719 | .719 | .938 | .450 / .233 / .140 / .095 | .667 | .733 | 27.27 / 34.35 | 4,346 |
| Hybrid | .812 | 1.000 | 1.000 | 1.000 | .750 / .333 / .200 / .100 | .958 | .969 | 29.89 / 39.63 | 3,699 |
| Hybrid and neighboring expansion | .812 | 1.000 | 1.000 | 1.000 | .750 / .333 / .200 / .100 | .958 | .969 | 35.85 / 48.74 | 3,699 |

| Category | Baseline R@3 | Domain R@3 |
| --- | ---: | ---: |
| Exact entity | 1.00 | 1.00 |
| Product | 1.00 | 1.00 |
| Commercial | .50 | 1.00 |
| Numeric | 1.00 | 1.00 |
| Czech variation | .50 | 1.00 |
| Multi-document | .50 | 1.00 |
| Historical | 1.00 | 1.00 |
| Conflicting evidence | .75 | 1.00 |
| Unanswerable | N/A | N/A |
| Adversarial | 1.00 | 1.00 |

Of two conflict queries, domain lexical retrieved both sides in both cases. Baseline retrieved both sides in one. Context evidence coverage was .813 baseline and 1.0 domain. Every returned citation resolved in these fixtures. The lexical configurations returned no candidates on all four no-evidence cases. Vector and hybrid returned candidates in all four, even when the context marked insufficient evidence. Citation resolution only validates references. Testing answer-level relevance and claim support requires separate judgments. The raw report includes category metrics, ranks, budget metrics and timings. Isolated backfill wrote 19 runs in about 83 ms. Local embedding indexed 14 visible hashes in 389 ms. [Frozen judgments](../eval/retrieval/m3-frozen.json) · [Evaluation results](../eval/results/2026-12-15-m3-retrieval.json)

The frozen corpus mostly has single-chunk documents and supplies little evidence about adjacency. Within-section expansion produced no quality gain on the frozen set and stays disabled by default. A separate two-passage diagnostic recovered a neighboring pallet exception, raising coverage from one of two to two of two. Context grew from 2,277 to 2,633 estimated tokens. Under a budget that fit only the first passage, the assembler omitted both and recorded the reason. Trusted callers can opt into this commercial evidence mode. Table context retains the existing row/header representation. Full parent-child retrieval, query decomposition, generic multi-query expansion and cross-encoder or model reranking remain unevaluated. A separate reranker would not address the initial lexical coverage failures, and these labeled results do not justify adding one. Structured routing and tool execution were checked in integration, including executing the existing deterministic engine with an explicit 500-unit scenario override. The frozen score table does not estimate structured routing accuracy.

## Context, citations and tool security

The query planner classifies exact product, supplier, procurement, commercial, document, historical, synthesis and mixed questions. The original question travels unchanged. A future executor must ask for or resolve ambiguous supplier restrictions, versions and product IDs. Candidate search uses indexed PostgreSQL lexical and identifier channels and can optionally fuse vector ranks. SQL applies current-version and current-run constraints and workspace predicates before ranking. A trusted version-specific grant is required for historical evidence. Matching and product lookup reject stale provenance after soft deletion. The stored matching identity may temporarily be hidden after its last indexed source disappears, even when another offer still exists, until matching refreshes that source. Evidence is derived and existing offers, reviews and comparisons remain intact.

The context budget accounts for model limits and external prompt reserves, uses an intentionally conservative UTF-8 byte estimate, and reports excluded chunks, duplicates, coverage, omitted groups and estimated tokens. Whole table chunks and adjacent selected passages sharing a heading stay together. Reviewed and provisional terms carry status, scope and validity. A potential contradiction is included atomically or reported explicitly as omitted. Review precedence and true commercial resolution remain in the deterministic engine. Passage citations resolve source rows and cells from parser output. Terms carry a review revision. Comparison citations resolve immutable snapshot lines. A nonexistent source, wrong workspace or version, deleted record, superseded run, or mismatched quote fails validation. Quote validation normalizes whitespace. Claim support remains uncertain unless a separate verifier evaluates it.

The typed registry exposes the existing six procurement tools and scoped supplier/product lookup, document search, commercial evidence, citation verification and comparison history. Inputs are strict schemas, unknown tools are rejected, and outputs have runtime schemas and a size ceiling. Reads use bounded PostgreSQL statements in read-only snapshots, while scenario calculations use the existing bounded solver. Model-supplied arguments cannot set workspace or grant historical access. Telemetry uses an injectable sink with operation and correlation IDs, query category, index version, candidate counts, stage timing, fallback state and citation status. It omits raw queries, document text and internal error messages. No reranking stage runs. Production monitoring and cancellation under concurrency remain to be verified.

Security checks covered poisoned document text returned as quoted data, forged sources, wrong versions, quote mismatch, cross-workspace requests and citations, invalid dates and metadata input, historical grants, excessive query and result limits, stale terms, and telemetry redaction. Scope is enforced in session-bound application calls and SQL predicates. Database role or RLS isolation and multi-workspace membership checks remain outstanding. There is no model-driven executor or answer UI.

## PostgreSQL scale rehearsal

Apple M4, 16 GiB host RAM, isolated Docker PostgreSQL 15, one workspace and 20 generated chunks per document, 30 warm requests per case. The project filter selects 10% of documents. Exact-vector probes use deterministic synthetic 1024-dimensional vectors. Times include the application SQL call and ranking. They exclude provider inference. The indexing timings measure server-side fixture generation and insertion into existing indexes, and the vector timing includes generating the synthetic vectors in SQL.

| Documents / chunks | Identifier p50 / p95 ms | Lexical p50 / p95 ms | Scoped lexical p50 / p95 ms | Exact vector p50 / p95 ms | Scoped vector p50 / p95 ms |
| --- | --- | --- | --- | --- | --- |
| 100 / 2,000 | 1.14 / 1.88 | 2.19 / 2.37 | 0.92 / 1.02 | 9.03 / 9.70 | 2.48 / 2.83 |
| 1,000 / 20,000 | 3.37 / 5.20 | 17.33 / 17.72 | 2.70 / 3.02 | 108.73 / 112.79 | 10.01 / 10.86 |
| 2,500 / 50,000 | 1.15 / 1.51 | 39.14 / 42.89 | 4.99 / 6.31 | 366.29 / 443.64 | 26.72 / 28.36 |

| Chunks | Lexical fixture write | Vector fixture write | Rebuild lexical GIN | Chunk and index bytes | Vector and index bytes | Node RSS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2,000 | 54 ms | 1.66 s | 3.74 ms | 1.82 MB | 11.65 MB | 252 MB |
| 20,000 | 615 ms | 14.75 s | 36.01 ms | 17.14 MB | 115.62 MB | 210 MB |
| 50,000 | 2.44 s | 40.10 s | 161.82 ms | 47.42 MB | 288.93 MB | 47 MB |

At 50,000 chunks the identifier and lexical queries used GIN bitmap scans. Project-scoped queries used the project and document-version indexes. Exact vector used the model/hash primary key and a bounded sort, with about 37 KiB reported for the sort itself. Node RSS is an observed process snapshot. Server-wide memory, cold and concurrent workloads, provider throughput and ANN recall are open. Published timings characterize this generated distribution. A scoped HNSW experiment is worth running when a representative corpus establishes the filter selectivity, vector quality and p95 target. PostgreSQL met the tested lexical needs. [Scale measurements and query plans](../eval/results/2026-12-15-m3-scale.json)

## Verification and release

- Local TypeScript, ESLint, production build and diff checks passed. The high-severity dependency audit gate passed with 10 moderate findings. See [dependency tracking](security-dependencies.md).
- PostgreSQL suite passed 171 of 175 tests, including all four migration tests. Four live commercial-provider tests were skipped.
- Procurement scored 25/25 scenarios and 235/235 checks. Commercial extraction passed the 10 dev and 15 held-out examples with zero false approvals. All four impact checks passed.
- Browser smoke passed 34/34. The connected records journey, procurement workflow and commercial review at 1440 and 390 CSS pixels passed.
- The frozen runner gates default retrieval, authorized historical access and returned citation integrity. CI now runs the provider-free frozen evaluation.
- Remaining gates are M3 remote CI, authorized real-data evaluation, commercial provider verification and cost/latency benchmarking, tenant isolation hardening, calibrated answer abstention and claim support. No production deployment or external supplier-data transfer occurred.

## Commits and files

| Commit | Scope |
| --- | --- |
| `fd361b6` | Baseline diagnosis and frozen judgments |
| `d6b732b` | Routing, retrieval and current catalog guards, context, citations, tooling, telemetry and regressions |
| `c9fb5e2` | Evaluation and scale runners, measured results, CI gate, architecture and roadmap |
| Follow-up verification commit | Adjacent-context diagnostic and combined product/commercial routing |

Retrieval code and routing tests live in `src/server/retrieval/`. Commercial term reads, matching, record deletion and procurement tools reuse their existing modules. Integration coverage extends `src/server/ingestion.test.ts` and `src/server/procurement.test.ts`. Benchmark runners and fixtures live in `eval/retrieval/`. The architecture, retrieval and evaluation docs describe the new behavior and the roadmap records the release gates.

Milestone 4 should start with a bounded read-only executor over trusted project and supplier IDs, explicit versions and immutable comparison references. Freeze answer-level judgments for attribution, calculations, conflicts and abstention before wiring a commercial model. Require verified current citations and exact engine calculation provenance in answer acceptance. Pilot provider evaluation and a security review should precede conversational rollout.
