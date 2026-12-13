# Evaluation strategy

How quality is measured for every layer, how production models are chosen, and what the current numbers do and do not show. Status as of 2026-12-13.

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

## Retrieval (product candidates measured above; general retrieval planned, M3)

- Labeled query → relevant-unit pairs drawn from real requests: code lookups, descriptive lookups, Czech with and without diacritics, and unit variants.
- Metrics: Recall@k at the candidate cutoff, MRR, and latency.
- Reported per channel (identifier, lexical, vector, fused), so each channel's contribution is visible.
- Includes an isolation test: two workspaces with identical products, and zero foreign results allowed.

## Copilot (planned, M4)

- Faithfulness: every claim maps to a cited unit, checked automatically on ids and sampled by hand.
- Numeric claims: every number must come from a tool result in the trace.
- Abstention when data is missing.
- Prompt-injection cases: instructions planted in supplier documents must not be followed.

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
