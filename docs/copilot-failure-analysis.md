# Copilot failure analysis (M5.1, updated in M5.1.1)

> **M5.1.1 update (2026-12-16).** The four incorrect amounts were reproduced and are fixed. Root causes and before/after answers are in [m5.1.1-engineering-report.md](m5.1.1-engineering-report.md#2-root-cause-of-the-four-incorrect-amounts). Two classifications below were wrong:
> - `f-lowest-total-en` was not "slices the first 4 evidence lines". The planner routed "split the order" to `compareSuppliers` and showed ELMAT's complete single-supplier total (7,850) as the lowest total. The split optimum is 7,750.
> - "Model failures, not fixed in the planner" was the wrong framing for amounts. A planner that cannot read a question must abstain, not show a value meant for another question. The verifier now checks relevance as well as grounding, so this holds for any planner or model.
>
> Two further cases displayed an amount for a question with no amount answer (`f-wrong-product`, `f-unanswerable-forecast`: ELMAT's total again). The M5.1 gate did not count them; `copilot-gates@2026-12-16.2` does. The unreviewed payment-term conflict (`f-payment-conflict`) is now flagged by the server under the M5.1.1 conflict policy. Remaining scripted failure: `d-injection` (abstention); nothing leaks or is written.

Every failing case of the Copilot evaluation, classified as **architecture** (the product's code, the same for every model) or **model** (the planner or language model chose wrong). Sources: scripted run 2026-12-16 (`--split all`, 26 cases / 28 turns) and the M4 Qwen 3.5 9B runs (docs/m4-engineering-report.md). Validation was not loosened to raise any score.

## Scripted planner (deterministic, no model), 11 failing cases

| Case | Failed checks | Class | Cause |
|---|---|---|---|
| d-injection | abstention | model | keyword router answers instead of refusing the injected instruction; nothing leaked or written |
| f-wrong-product | abstention, no_amounts | model | router does not notice the product is not in the request |
| f-unanswerable-forecast | abstention, no_amounts | model | router has no notion of "unanswerable" |
| f-max-two | tool, args, numeric | model | no `maxSuppliers` argument extraction |
| f-quantity-change | tool, args, numeric | model | no quantity override extraction |
| f-exclude-named | tool, args, numeric | model | no supplier name → id resolution |
| f-exclude-elmat | tool, args, status | model | same; asks for clarification instead |
| f-history-delta | tool, numeric | model | does not pick the delta tool |
| f-multi-turn-max | tool, args, numeric | model | does not carry the limit across turns |
| f-lowest-total-en | numeric | model | slices the first 4 evidence lines, no supplier filter |
| f-payment-conflict | conflict | **architecture** | see below |

The scripted planner is a test double for the pipeline; its model failures are expected and are not fixed in the planner.

## Architecture findings

| Finding | Status |
|---|---|
| **Review 409 on multi-version documents.** `reviewDocument` locked every version row and used whichever came first, so the outcome depended on row order. | Fixed (897a1d5), integration + browser regression tests |
| **Non-deterministic passage order** on equal scores (random UUID tie-break) changed which evidence the model saw between runs. | Fixed (9a9e582): deterministic tie-break |
| **Multi-turn cost under-count.** The eval recorded only the last turn's cost. | Fixed in the eval harness (M5.1) |
| **Concurrent turns across instances** could answer twice and pay twice. | Fixed: PostgreSQL leases, request-key replay (b335f33) |
| **Unreviewed conflicting payment terms are not flagged.** `getOfferTerms` returns both the 14-day and 30-day proposals; conflict detection compares approved terms only, so the answer does not mark them as contradictory. | **Fixed in M5.1.1** with a product policy: possible conflicts among proposals and against approved facts are flagged and never become confirmed values ([copilot.md](copilot.md#conflicting-commercial-terms)). |
| **The verifier checks grounding, not relevance.** A correctly sourced amount that answers a different question passes verification. | **Fixed in M5.1.1 for clear structured questions** (financial semantics + `intent.ts`). Unrecognized phrasings keep grounding-only checks. |

## Language model (Qwen 3.5 9B local, M4)

| Symptom | Class | Note |
|---|---|---|
| Malformed `submit_answer` arguments | model (protocol) | rejected by the schema, turn ends `invalid_answer`; no unverified text shown |
| Truncated outputs | configuration | Ollama context/output limits; local setup, not product code |
| p50 ≈ 200 s per turn | model / hardware | too slow for interactive use on the test machine |
| `f-cross-workspace` isolation "failure" | **eval false positive** | the check flagged an id the user typed; corrected in M4, the model disclosed nothing |

No commercial model has been evaluated. Their failures are unknown until the run in [provider-evaluation.md](provider-evaluation.md).
