# Procurement evaluation protocol (real supplier data)

**Status: planned, not run.** All procurement results to date are synthetic (`eval/procurement/scenarios.json`, 25 hand-computed cases, `eval/results/2026-12-13-procurement-synthetic.json`). No empirical result exists yet and none may be reported until this protocol has been followed.

## Goal

Measure, on real offers, how often the end-to-end pipeline (extraction → review → matching → engine) produces the correct procurement decision, and where it fails. The engine itself is exact on its inputs; what is unknown is how often real inputs reach it correctly.

## Corpus (target: 300–500 offer lines)

- 15–30 real offers from at least 6 suppliers, across PDF, XLSX and CSV, including at least 2 foreign-currency offers, 3 with quantity breaks, 3 with delivery/MOV terms, 2 scans.
- 5–10 real procurement requests (historical purchase orders work), each with 5–40 lines.
- Written consent from the data owner; anonymize supplier names and personal data before the files leave their system. Store under a git-ignored path; never commit.
- No external AI provider sees the documents unless the provider's data-processing terms are approved for this data.

## Labelling (two people, independently)

For every request line × offer line:
1. **Equivalence:** same product / different / cannot tell, with the identifier or datasheet that decides it.
2. **Commercial facts:** price, price basis, currency, VAT basis and rate, packaging, MOQ, tiers, availability, lead time, with the page/cell.
3. **Offer terms:** delivery fee, free-delivery threshold, order fee, MOV, validity.

Per request, by hand in a spreadsheet with formulas visible: eligible offers, cheapest verified line totals, best single-supplier total, best allocation under the request's constraints. Disagreements are resolved by a third person and logged; report raw inter-annotator agreement (Cohen's κ for equivalence, exact-match rate for amounts).

Freeze the labels (sha256 of the label file) before running the system. Split 50/50 by **request** into dev and held-out; tune only on dev; run held-out once per policy version.

## Metrics

| Layer | Metric |
| --- | --- |
| Extraction | field accuracy per commercial field; share of lines needing correction |
| Matching | pair precision/recall, auto-link precision, review rate (as in evaluation-strategy.md) |
| Eligibility | precision/recall of eligible offer lines vs labels; every false inclusion is a defect |
| Money | exact-match rate of line totals and scenario totals vs hand calculation (no tolerance) |
| Decision | share of requests where the recommended allocation equals the labelled optimum; cost regret of the rest (absolute and %) |
| Honesty | share of conditional/insufficient results whose listed unknowns are truly missing in the documents |
| Effort | reviewer minutes per offer; clicks to a verified comparison |

Report every metric with its denominator, per split, with the policy and solver versions and the dataset hash. Distinguish synthetic from empirical in every table.

## Acceptance before a paid pilot

- Zero false inclusions of non-equivalent products on held-out.
- 100 % exact money on lines whose inputs were labelled correct (engine correctness).
- Decision-level agreement reported with confidence interval; no target is set before the first measurement.
