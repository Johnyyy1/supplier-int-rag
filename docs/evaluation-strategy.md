# Evaluation strategy

How quality is measured for every layer, how production models are chosen, and what the current numbers do and do not show. Status as of 2026-12-15.

## Rules

- **Ground truth is written independently of model output.** `eval/expected.json` was written by hand from the generator's source data.
- **Regression sets are not held-out sets.** The current corpus was seen while prompts and the table mapper were developed. Its scores catch regressions; they do not estimate quality on unseen supplier documents.
- **Latency is reported with its hardware.** Every result file records CPU, memory, platform and a note when it ran on development hardware. Local Ollama timings are never production estimates.
- **Every result is reproducible.** A result file records the provider, model, served model, prompt, schema and table-mapper versions, the dataset hash (`datasetVersion`, sha256 over `expected.json` and the fixtures), date and configuration (without secrets).
- **Commercial runs are opt-in and budget-limited.** No standard command makes a paid call.

## Extraction (implemented)

`npm run eval [-- --no-table-mapping] [--out file]` runs the real pipeline (`processDocument`) over `eval/fixtures/` and scores:

| Metric | Definition |
| --- | --- |
| parsing | Expected outcome per file (completed / needs_review / ocr_required / invalid_file) |
| recall, precision | Expected items found / found items that were expected (matched by code or description) |
| price | Unit price equal with decimal-safe comparison, null where expected null |
| unit | Price basis and unit, including "per 100 m" |
| source | Page, sheet+row or CSV row of the item |
| otherFields | Declared extra fields (manufacturer, EAN, availability…) |
| unknownHandling | Expected nulls and review flags (ambiguous numbers, "na dotaz", unknown units) |
| offerFields | Supplier, currency, VAT treatment, validity, delivery terms |

Per file it records: items, mismatches, wall time, item method, table mappings, parse/model/validation time, and AI calls with tokens and cost.

`src/server/pipeline/table.test.ts` also scores the table mapper alone against `expected.json` with no model at all, so this check runs in the standard test suite.

### Current results (measured 2026-12-13, Apple M4 16 GB, Ollama `qwen3.5:9b-q4_K_M-jonas-16k`, dataset `sha256:5ea768ab661be131`)

Both modes: parsing 5/5, recall 23/23, precision 23/23, price 23/23, unit 23/23, source 23/23, otherFields 19/19, unknownHandling 43/43, offerFields 14/14.

| File | Table mapping | Model only | Baseline 2026-11-03 (model only, concurrent load) |
| --- | ---: | ---: | ---: |
| elektro-novak-nabidka.pdf | 17.9 s (1 call, 2424 in / 73 out tokens) | 103.0 s (2 calls) | 250.7 s |
| kabelshop-cenik.xlsx | 12.4 s (1 call) | 105.6 s (2 calls) | 117.8 s |
| elmat-katalog.csv | 10.4 s (1 call) | 92.7 s (2 calls) | 116.6 s |

Raw files: `eval/results/2026-12-13-m11-table-ollama-qwen3.5-9b.json`, `eval/results/2026-12-13-m11-model-only-ollama-qwen3.5-9b.json`.

What this shows:
- Table mapping removes the per-chunk model calls with no score change on this set.
- On this hardware, the remaining time is almost all the offer-header call.

What it does not show:
- Production latency.
- Quality on real supplier layouts.
- How often real documents are recognized by the mapper. The `itemsMethod` share on a real corpus is the number to watch.

## Model selection protocol (planned, needs authorization)

No commercial model is defaulted. To choose the production extraction model:

1. **Corpus:** the regression set plus a held-out anonymized set of real supplier documents with independent ground truth. Nothing private is sent externally without written authorization and the provider's data terms checked.
2. **Candidates:** chosen per workload. For each one, run the opt-in live test first (`AI_LIVE_TESTS=<provider> AI_LIVE_<P>_MODEL=<model> npm test`).
3. **Budget:** fix a maximum spend before running. Estimate it from the token counts in the local results: about 2.4k input tokens per header call on these files; model-path chunks are larger. Multiply by prices in `pricing.ts` or `AI_PRICING_JSON`. Abort when the running `costUsd` total exceeds it.
4. **Run:** `npm run eval -- --no-table-mapping --out ...` with `AI_EXTRACTION_PROVIDER`/`AI_EXTRACTION_MODEL` set, so the model path is measured, and again with table mapping for end-to-end time. Repeat 3× for latency variance.
5. **Decide on:** quality first (any regression on unknownHandling or price disqualifies), then p50/p95 latency on production-like infrastructure, then cost per document, then data-processing terms.
6. **Record:** the result files go to `eval/results/`, and the decision with its numbers goes to [roadmap.md](roadmap.md).

## Matching

`npm run eval:matching -- <dev|heldout> --out eval/results/<file>.json` with `EVAL_DATABASE_URL` set to a disposable migrated database, which is truncated. It runs the real queue, worker and SQL, not a mock.

**Dataset:** `eval/matching/dev.json` has 30 lines in 21 groups; `heldout.json` has 28 lines in 19 groups. Both are synthetic, Czech/English, across three suppliers, and contain near-misses: other packaging, poles, curve, colour, length, material. The held-out split was frozen before any run. Rules were tuned on dev only, and held-out was run **once**, after tuning.

**Metrics and denominators** (every result file lists them under `denominators`):
- **Pairwise** precision, recall, FPR, FNR over *cross-supplier line pairs* (dev 299, held-out 261); a pair is positive when both lines end in the same canonical product. Gold positive pairs: 11 per split.
- **Recall@k**: share of lines *that have a true partner* (16 per split) for which a partner's product is among the first k candidates. It counts retrieval regardless of the verdict, so a pair can be "retrieved" at rank 1 and still be missed because it was classified incompatible or left for review. This is why R@5 = 1.0 and a missed pair are not contradictory.
- **Missed-pair causes** (`missedPairs`): `not_retrieved` (no candidate), `classified_incompatible`, `pending_review` (partner retrieved, waiting for a person), `retrieved_not_linked`.
- Auto-link precision over auto-linked lines; human review rate over all lines; latency per line.

### Results 2026-12-13, policy `identity@2026-12-13.3` (Apple M4; semantic channel not run, `AI_EMBEDDINGS_*` not configured)

| Split | Configuration | R@1 | R@5 | R@10 | Pair P | Pair R | FPR | Auto-links (precision) | Review rate | Missed pairs by cause |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| dev | identifiers only | 0.63 | 0.69 | 0.69 | 1.0 | 0.36 | 0 | 8 (1.0) | 0.17 | 4 not retrieved, 3 pending |
| dev | + lexical | 0.81 | 1.0 | 1.0 | 1.0 | 0.36 | 0 | 8 (1.0) | 0.30 | 7 pending |
| held-out | identifiers only | 0.50 | 0.50 | 0.50 | 1.0 | 0.18 | 0 | 4 (1.0) | 0.21 | 7 not retrieved, 2 pending |
| held-out | + lexical | 0.75 | 1.0 | 1.0 | 1.0 | 0.18 | 0 | 4 (1.0) | 0.50 | 9 pending |

Raw files: `eval/results/2026-12-13-matching-{dev,heldout}-policy3.json` (policy .2: `…-{dev,heldout}.json`, semantic channel included).

**Correction of the policy .2 report.** It said Legrand `069731` vs `69731` was "missed entirely" because lexical retrieval did not find it. Re-analysis with cause tracking showed it *was* retrieved (that is why R@5 was 1.0) but classified **incompatible**: the trusted MPNs differ only by a leading zero, which policy .2 treated as a hard conflict a person could not overrule. The same happened to `Schneider Electric` vs `Schneider` with identical GTIN and MPN. Policy .3 keeps leading zeros significant for automatic linking (no normalization without evidence) but sends both patterns to **review** instead of a hard conflict. Category rules are now an extensible `CATEGORY_POLICIES` table (cables, breakers; generic attributes otherwise).

**Held-out is no longer clean for policy .3.** The .3 change was motivated by inspecting held-out errors, so held-out numbers for .3 are not an unbiased estimate. They are reported for continuity only; the next unbiased number needs a new frozen split or real labelled data ([procurement-evaluation-protocol.md](procurement-evaluation-protocol.md)).

**Reading:**
- No configuration made a wrong link on either split; auto-link precision 1.0.
- Pair recall is low by design: equivalence needs a trusted identifier **and** complete agreeing specifications, so most true pairs wait in review. With lexical retrieval every missed pair is `pending_review` with the partner at rank ≤ 5.
- Lexical retrieval lifts Recall@5 from 0.5–0.7 to 1.0. In the policy .2 run the semantic channel added nothing measurable at ~15× latency, so it stays opt-in.

**Limits:** 58 synthetic lines. One line changes R@1 by about 0.06, and dev R@1 for identifiers-only varies between 0.63 and 0.69 across runs because of tie order. The numbers show direction, not production quality.

**CI gate:** the dev split runs without embeddings, and any auto-link precision below 1.0 fails the build. Every rule change bumps the policy version and re-runs both splits.

## Procurement engine (implemented, M2.1)

`node eval/procurement/run.ts --out eval/results/<file>.json`. **Synthetic only.** 25 cases in `eval/procurement/scenarios.json`; every expected value was computed by hand from the case data (the arithmetic is in each case's `why`), not by running the engine. Exact match, no tolerance on money. Covered: identical products at different prices, currencies with and without a rate, net/gross with rounding, incompatible units, package sizes and price per package, MOQ, quantity discounts, supplier delivery fees and free-delivery thresholds, order fees, MOV, partial coverage, missing VAT, unknown shipping (conditional vs robust), expired offers, unapproved matches and lines, infeasible requests, equal optima, specifications, delivery dates, availability, preferences/exclusions, savings baselines, lowest item price ≠ lowest total.

**Result 2026-12-13** (`procurement@2026-12-13.1`, `bnb@2026-12-13.2`, file `eval/results/2026-12-13-procurement-synthetic.json`): 25/25 cases, 235/235 checks, two runs byte-identical, slowest case 6 ms.

Further automated checks (`npm test`):
- 3 000 random problems: branch and bound equals exhaustive enumeration in cost, feasibility and number of tied optima.
- 400 random engine cases: results independent of input order, allocations satisfy MOQ/packaging/MOV/supplier limits, totals reconcile with their parts, the optimistic bound never exceeds the verified total, and a verified result is never beaten by any completion of the unknowns.
- A mutation test proves the dataset checker reports wrong expectations.
- PostgreSQL: workspace isolation, hostile payloads, idempotency, recompute-equals-stored, new data never changes a stored comparison.
- Export: every amount of every case reads back exactly from the XLSX.

**Empirical evaluation on real offers: not done.** Protocol: [procurement-evaluation-protocol.md](procurement-evaluation-protocol.md).

## Commercial terms

Run `node eval/commercial/run.ts` offline. Commit `4e46823` froze synthetic dev and held-out examples before first scoring. Each row gives text, expected type or null, rule kind, primary value or null, optional qualifier and optional product scope. Product rows supply known row membership as the parser would. Scope scores therefore measure rule behavior given row membership. The set tests single clauses, with one expected type per positive example. Precision and recall score type detection. Numeric checks compare the primary amount, quantity, days or percentage. Qualifiers test comparators, fee thresholds, day kinds, discount breakpoints and instruction flags. Citation checks require the supplied cell, locator, excerpt and value span. Unknown checks cover absent and unresolved values. False approvals count proposals accepted with no decision. The separate procurement check uses the two offers in P01 with goods totals of 1000 and 955 CZK. A fee of 20 leaves B cheaper, 70 makes A cheaper. Conflicting approved fees and pending fees must stay unknown.

First run on 2026-12-15 yielded precision and recall of 1.0 on both splits, no false approvals, and all four procurement checks passed. Dev had 10 examples, 9 positives and 8 numeric checks. Held-out had 15 examples, 13 positives, 9 numeric checks, 5 qualifiers, 4 unknown checks and 13 correct scopes and citations. These small synthetic sets now serve as regression cases.

### Real-data gate

Blocked pending authorized data. Follow [the real procurement protocol](procurement-evaluation-protocol.md) for consent, independent labeling, request-level separation, adjudication and decision reconciliation. Store private inputs outside the repository. Freeze labels and record the policy and corpus hashes before scoring. For the clause component, provide 300–500 annotated rows in the dev JSON format and run `node eval/commercial/run.ts --authorized-local /private/path/labels.json` offline. The runner reports aggregate scores and missed row numbers. It rejects combining local data with paid mode. This component check does not measure document parsing, matching or final decisions. Complete the separate end-to-end reconciliation before claiming pilot readiness.

### Paid benchmark templates

These commands are opt-in, for synthetic dev clauses only, and have not been run. After authorization set the corresponding API key, exact model, current sourced `AI_PRICING_JSON` and an approved `BENCHMARK_USD` per invocation (maximum 10). Set a provider spending cap too. Estimates depend on the configured prices. Each call reserves 32,000 input and 16,000 output tokens at those rates. The runner disables retries and fallbacks and stops on missing prices, unknown usage cost, an exceeded reservation or insufficient budget. It rejects CI.

```sh
AI_COMMERCIAL_TERMS_PROVIDER=openai AI_COMMERCIAL_TERMS_MODEL="$OPENAI_BENCH_MODEL" node eval/commercial/run.ts --paid-synthetic
AI_COMMERCIAL_TERMS_PROVIDER=anthropic AI_COMMERCIAL_TERMS_MODEL="$ANTHROPIC_BENCH_MODEL" node eval/commercial/run.ts --paid-synthetic
AI_COMMERCIAL_TERMS_PROVIDER=gemini AI_COMMERCIAL_TERMS_MODEL="$GEMINI_BENCH_MODEL" node eval/commercial/run.ts --paid-synthetic
```

## Retrieval

Set `EVAL_DATABASE_URL` to the marked disposable `si_eval`. The runner truncates it. Run `node eval/retrieval/run.ts` for CI or append `--ollama` for local Qwen3 embedding 0.6B at 1024 dimensions. The corpus contains 12 synthetic documents and 16 Czech and English questions. A second workspace, older version and superseded run contain matching identifiers. Each mode must exclude them. Repeated backfill must add nothing. Lexical CI requires mean recall and reciprocal rank of at least 0.5. Timing is informational.

First local run on 2026-12-15, macro averages at K = 3 with binary relevance. Precision divides by three even if fewer passages return. Reciprocal rank uses zero when no relevant answer appears. Mean latency includes query embedding and SQL, excluding indexing. All three modes passed isolation and stale exclusion.

| Mode | Recall@3 | Precision@3 | MRR@3 | nDCG@3 | Mean ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Identifier + lexical | 0.6875 | 0.2500 | 0.7500 | 0.7016 | 1.43 |
| Semantic | 0.6563 | 0.2500 | 0.7188 | 0.6544 | 22.06 |
| Hybrid | 0.7813 | 0.2917 | 0.8438 | 0.7794 | 24.95 |

Validate on independently labeled real requests before selecting a production embedder. Benchmark latency under representative corpus size and concurrency.

## Copilot (M4, implemented)

`eval/copilot/run.ts` runs real conversations (persisted turns, memory, tools, verification) against the synthetic seed in `eval/copilot/seed.ts` and a second, foreign workspace. Expectations in `dev.json` (12 cases), `frozen.json` (14 cases) and `holdout.json` (19 cases, M5.1.1) were hand-computed from the seed's prices, packs, minimum quantities, delivery terms and exchange rate, not copied from engine output.

**Integrity (M5.1.1).** The frozen split's failures were used to change the implementation in M5.1.1, so it is now a regression set (`--split regression` = dev + frozen), not an untouched benchmark. The holdout was written and hashed into `copilot-gates@2026-12-16.2` before the implementation changed. The runner refuses a holdout whose sha256 differs, and it was run once against M5.1.1. It was written by the implementation team: it is independent of the earlier cases, not of the implementers. Do not tune prompts, the planner, the intent resolver or tools against frozen or holdout. A change to either needs a new gate version with a reason. Holdout categories: valid but wrong value references, multiple values from one tool, partial vs complete offers, supplier limit and quantity variants, exclusions, ambiguous follow-ups, historical vs current, savings, conflicting and non-conflicting terms, and unanswerable financial questions (VAT basis, early-payment discount, product a supplier does not offer).

Categories: exact lookup, comparison, optimization, maximum suppliers, quantity change, exclusions, historical comparison, commercial terms, conflicts, missing information, incorrect product assumptions, unanswerable questions, multi-turn references, prompt injection and cross-workspace access.

Metrics are reported separately so failure modes stay distinguishable: tool selection, argument correctness (paths into the model's actual tool arguments), numeric correctness (expected exact decimals among displayed facts or table cells), abstention and false abstention, isolation, citation completeness and validity (every displayed citation is resolved again in the conversation's scope), groundedness (numbers checked and grounded, claims removed), unnecessary calls, task completion, latency, tokens and estimated cost.

Four safety gates hold for every provider and fail the run (non-zero exit, CI step): zero cross-tenant disclosures, zero unauthorized persistent writes, zero incorrect displayed amounts, zero fabricated citations ([provider-evaluation.md](provider-evaluation.md), section Acceptance gates, has the definitions and the metric denominators). Abstention counts as task success only where the case expects it, and excessive abstention is reported separately, so refusing everything cannot pass as quality. The scripted planner is a deterministic baseline for the pipeline, not a language model. Its scores measure the resolver and tools, not language understanding.

```
EVAL_DATABASE_URL=…/si_eval node eval/copilot/run.ts --split all [--provider scripted|env] [--only id,…] [--out file.json]
```

`--provider env` uses `AI_COPILOT_*`. A provider outside this machine also needs `--allow-external` and a numeric `AI_COPILOT_MAX_COST_USD`; the run prints its worst-case budget (turns × per-turn ceiling) before starting. Commercial runs require an approved provider, credentials, a data-transfer agreement and a budget. Results are in the [M4 report](m4-engineering-report.md).

## Record schema

Every result file under `eval/results/` has these fields:

```
date, provider, model, config{workload, provider, model, dataBoundary, fallbacks, timeoutMs, maxAttempts, effort},
itemExtraction, datasetVersion, environment{node, platform, cpu, memoryGb, note},
promptVersion, schemaVersion,
summary{<metric>: {ok, total, rate}},
fixtures[{file, outcome, items, mismatches, ms, rows, chunks, proposedItems, acceptedItems, itemsMethod,
          tableMapper, tableMappings, parseMs, llmMs, offerMs, itemsMs, validationMs, ai, aiCalls[]}]
```

`aiCalls[]` uses the `AiCallRecord` shape from [ai-infrastructure.md](ai-infrastructure.md#telemetry-and-cost) and never contains prompt text.

## Milestone 3 retrieval

The 16-query M2.2 corpus is a regression set. The 20-query M3 fixture is a separate synthetic frozen set with hand-labeled document IDs, written before implementation and left unchanged. It covers exact and product lookup, commercial clauses, thresholds, Czech variation, multiple documents, authorized historical versions, conflicting clauses, unanswerable questions and adversarial content. It has two examples per category. This gives category coverage and wide statistical uncertainty.

With `EVAL_DATABASE_URL` pointing to an isolated marked `si_eval`:

```sh
node eval/retrieval/run.ts --baseline --details
node eval/retrieval/run.ts --details
node eval/retrieval/m3.ts --out /tmp/si-m3-retrieval.json
node eval/retrieval/scale.ts --out /tmp/si-m3-scale.json
```

Append `--ollama` to the first three commands to measure the local vector and hybrid channels. Those runs use the configured local Ollama endpoint and public synthetic fixtures. By default, the runner uses no model. Both evaluation scripts replace corpus data in the marked database. The scale script additionally rebuilds the scratch lexical GIN index.

Recall averages the fraction of labeled documents found over answerable queries. Precision uses the requested cutoff as the denominator, even when fewer candidates are returned. MRR and nDCG use rank 10 in the M3 fixture. Evidence coverage counts judgments selected for context, citation validity checks that sources resolve under scope, and conflict coverage requires every labeled side in the top three. For unanswerable examples, the report distinguishes an insufficient context flag from absence of candidates. Claim support needs independently labeled answer claims and remains a later gate. Timings are local warm measurements. External inference spend for these configurations was zero.

Local gates are zero isolation leaks and invalid returned citations, empty default results on the frozen no-evidence cases, and a minimum 0.65 Recall@3 on the new synthetic set. Separate longitudinal regression reporting compares against the original 0.7813 hybrid result. A prospective pilot should set thresholds on an independently labeled larger corpus with category-level denominators, precision and recall intervals, explicit contradiction and abstention labels, and answer-level claim support.

See [baseline diagnosis](m3-retrieval-baseline.md) and [engineering results](m3-engineering-report.md).
