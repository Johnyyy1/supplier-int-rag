# Extraction baseline — 2026-11-03

Real Ollama extraction against independently hand-written `eval/expected.json`; no mocked provider responses. The corpus contains actual PDF/XLSX/CSV files for fictional Czech suppliers, plus a scan and a deliberately invalid PDF.

Provider: `ollama`. Model: `qwen3.5:9b-q4_K_M-jonas-16k`. Prompt: `offer-extract@2026-11-03.4`. Schema: `offer-v3`.

| Metric | Passed / checked | Rate |
| --- | ---: | ---: |
| Expected parsing outcomes | 5/5 | 100% |
| Line-item recall | 23/23 | 100% |
| Line-item precision | 23/23 | 100% |
| Unit-price extraction | 23/23 | 100% |
| Price basis / unit | 23/23 | 100% |
| Source location | 23/23 | 100% |
| Other declared item fields | 19/19 | 100% |
| Missing / unknown handling | 43/43 | 100% |
| Declared offer fields | 14/14 | 100% |

All three readable documents appropriately finished in `needs_review`, because the fixtures contain missing prices, ambiguous numbers or units. The scan returned `ocr_required`; the fake PDF returned `invalid_file`. No scored mismatches were observed.

| File | Items | Outcome | Wall time |
| --- | ---: | --- | ---: |
| elektro-novak-nabidka.pdf | 8 | needs_review | 250.7 s |
| kabelshop-cenik.xlsx | 8 | needs_review | 117.8 s |
| elmat-katalog.csv | 7 | needs_review | 116.6 s |
| sken-nabidka.pdf | — | ocr_required | 0.0 s |
| poskozeny.pdf | — | invalid_file | 0.0 s |

Total wall time was about 8.1 minutes. The acceptance worker was active concurrently for part of this run, so these are not isolated throughput measurements. The local model does not meet the PRD’s two-minute processing target.

## What the scores cover

Price checks compare nullable unit prices using decimal-safe arithmetic. Unit checks compare the stated pricing basis (including a price per 100 m). Source scoring checks the PDF page, XLSX sheet and row, or CSV row. It does not independently score every bounding box, table column, or field-level semantic citation. Missing/unknown checks include null prices/quantities/totals and expected review flags.

These are selected expectations on only 23 items in clean generated layouts. Extra model fields are not comprehensively scored. A cell citation proves that source text exists, not that the model selected the right meaning. The prompt was refined using this corpus, so these results are a regression baseline rather than a held-out generalization estimate. Production quality requires a larger independently reviewed corpus of anonymized supplier documents.

Earlier raw runs are retained in `eval/results/`. One uncovered empty row identifiers despite valid field citations; the current prompt explicitly distinguishes row ids from cell ids, with a schema regression test.

## Reproduce

```sh
npm run eval -- --out eval/results/local-run.json
```

Configure the provider using `.env.example`. Model output and latency can differ across model versions and machines. Raw measured results: [final evaluation JSON](../eval/results/2026-11-03-final-ollama-qwen3.5-9b.json). Executed UI and persistence checks: [acceptance report](ingestion-acceptance.md).
