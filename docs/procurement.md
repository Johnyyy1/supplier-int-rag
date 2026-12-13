# Procurement decision engine (M2.1)

Deterministic, auditable comparison of reviewed supplier offers against a structured procurement request. No generative model computes a price, a total or an allocation; the engine is pure TypeScript over exact decimals.

| Piece | File |
| --- | --- |
| Value types (`Term<T>` known/unknown with provenance) | `src/lib/procurement/terms.ts` |
| Engine: eligibility, normalization, product/supplier level, scenarios, savings | `src/lib/procurement/engine.ts` (`procurement@2026-12-13.1`) |
| Exact solver + brute-force oracle | `src/lib/procurement/solver.ts` (`bnb@2026-12-13.2`) |
| Requests (versioned) | `src/server/procurement/requests.ts` |
| Reviewer-entered commercial terms | `src/server/procurement/offer-terms.ts` |
| DB → engine input snapshot | `src/server/procurement/inputs.ts` |
| Stored comparisons | `src/server/procurement/comparisons.ts` |
| XLSX export | `src/server/procurement/export.ts` |
| Read-only Copilot tools | `src/server/procurement/tools.ts` |
| UI | `src/components/procurement/*`, `/procurement/[id]` |

## Data model (migration 0006, additive)

- `procurement_requests`: workspace, project, name, status (`draft` / `ready` / `archived`), `current_version`, `duplicated_from`, author and timestamps.
- `procurement_request_versions`: immutable; `payload` = lines (stable line id, canonical product id, quantity, unit, required-by date, verifiable specifications, current supplier), currency, net/gross basis, preferred/excluded suppliers, max suppliers, exchange rates (rate + source + date), baseline supplier, historical cost (amount + source + date). Every edit appends a version under a row lock with an `expectedVersion` check (409 on conflict).
- `offer_terms`: append-only, latest row per document version applies. Delivery fee, free-delivery threshold, order fee, minimum order value, each `unknown` / `none` / known amount with VAT basis and rate; per-line availability and quantity breaks. A note (where it is stated) is required. Extraction does not structure these, so a reviewer enters them; unknown stays unknown.
- `procurement_comparisons`: request version, sha256 of the canonical input, policy, solver version, status, verification, full `input` and `result` (jsonb), diagnostics (timings, sizes; not part of the result). Unique on (workspace, request version, input hash).

Every query filters by workspace; references inside a request payload (products, suppliers) are checked against the caller's workspace, so foreign ids are indistinguishable from missing ones.

## Eligibility (an offer line enters only if all hold)

Product match `confirmed`, `auto_linked` or `distinct` to the requested canonical product (similarity candidates are shown only as excluded, with the reason); line approved in review; offer header approved; offer valid on the comparison date; price and price basis known; currency known and equal to the request currency or covered by an explicit rate; units convertible (`ks`/`m`/`kg` direct, `bal` only with known package content); packaging and MOQ in a compatible unit; required specifications verified by a trusted attribute; delivery days (if stated) meet the required date; supplier not excluded; availability (if stated) sufficient. Each failure is an exclusion code with a Czech explanation.

## Normalization

- Money is a decimal string; arithmetic in `src/server/pipeline/numbers.ts` (BigInt). No float ever touches an amount.
- A line total is one exact rational expression `quantity × price × VAT factor × rate ÷ basis`, rounded once to 0.01 half away from zero. Order-level charges likewise. Totals are sums of rounded amounts, so displayed parts always add up.
- VAT: converting net↔gross needs a known rate; otherwise the amount is unknown (for gross requests, the net amount is a valid lower bound and is reported as such).
- Purchased quantity = requested, raised to the MOQ, rounded up to whole packages; each quantity-break tier above that is a separate option (taken only if it is cheaper). Surplus is shown.
- Delivery: fee unless goods value ≥ free-delivery threshold (both in request currency/basis). Order fee always. Minimum order value: below it the supplier is infeasible in that scenario.
- Unknown terms propagate: the amount becomes `unknown` with the list of what is missing and its impact (`price`, `feasibility`, `info`).

## Optimization model

Single-award per request line (no quantity splitting between suppliers).

- Options: for each request line *i*, the eligible (offer line, purchase quantity) pairs *o* with exact cost *c(o)* in minor units.
- Variables: choose exactly one option per line; offer *s* is used if any chosen option belongs to it.
- Cost: Σ goods + Σ over used offers (order fee + delivery fee unless goods_s ≥ free threshold).
- Constraints: one option per line; goods_s ≥ MOV_s for used offers; number of distinct suppliers ≤ limit; scenario filters (only/excluded suppliers).
- Objective: minimize verified total cost.

Two passes per scenario:
1. **Verified**: only options and offers whose every relevant term is known.
2. **Optimistic lower bound**: unknown non-negative costs at zero, unknown amounts at their known lower bound (options without any bound are counted as `unboundedOptions`, so the bound is reported as partial). If it is cheaper than the verified optimum, the result is *conditional* and the UI names the unknowns that could reverse the ranking.

### Solver and guarantees

Exact depth-first branch and bound (`solve`): lines ordered by fewest options; bound = committed cost + cheapest remaining option per line + fees already incurred, with a supplier-limit-aware minimum; non-strict pruning keeps all ties (up to `maxAlternatives`). Statuses:

| Status | Meaning |
| --- | --- |
| `optimal` | Search completed; no allocation in the model is cheaper. Ties are listed. |
| `feasible_not_proven_optimal` | Node or time limit hit after a feasible allocation was found. Never labelled optimal. |
| `infeasible` | Search completed; no allocation satisfies the constraints. |
| `insufficient_information` | No allocation has all terms known; the optimistic lower bound is reported. |
| `timeout` | Limit hit before any feasible allocation. |

Server limits: 1 s and 2 000 000 nodes per scenario pass; requests ≤ 200 lines. `solver.test.ts` compares cost, feasibility and tie count with exhaustive enumeration (`bruteForce`) on 3 000 random problems. A time-limited stop is not reproducible by definition (the node limit is); such results say so.

**Why not a MILP solver:** realistic requests (tens of lines, a handful of suppliers) solve exactly in milliseconds (benchmark: 200 lines × 8 suppliers with fees, optimal, 39 ms), the model's fee/threshold logic is easy to state exactly here, and there is no native dependency or service to operate. The `Problem` → `SolverResult` interface is the seam for a MILP backend (e.g. HiGHS) if quantity splitting or much larger problems are needed.

## Scenarios and savings

Standard scenarios: lowest verified cost (with the request's supplier limit), single supplier, at most two suppliers, preferred suppliers only, without the request's excluded suppliers. Infeasible scenarios are shown as infeasible, never as a valid result.

Savings against explicit baselines only: cheapest complete single-supplier offer, a user-selected supplier, the current allocation (when every line names a current supplier) and a historical cost (when entered with source and date). Absolute and percentage, with notes on surplus and conditions. No baseline is invented; a missing one is shown with its reason.

## Reproducibility

The engine input contains everything the result depends on: request version, offer versions and extraction runs, approved field values with provenance (cell or review event), match decision ids, offer-terms rows, policy, solver version and limits, and the comparison date (Europe/Prague). It is built from one REPEATABLE READ snapshot. The canonical-JSON sha256 of the input is the idempotency key: comparing again with unchanged data returns the stored row; any change (new offer, review, match decision, terms, date) yields a new comparison. Stored comparisons are never rewritten; the UI flags them as stale (`requestChanged`, `dataChanged`, `dateChanged`). Tests recompute a stored input and require a byte-identical result.

## Export

`GET /api/procurement/comparisons/:id/export` → XLSX with eight sheets (Souhrn, Požadavek, Produkty, Dodavatelé, Alokace, Chybějící údaje, Zdroje, Předpoklady). Amounts are copied from the stored result and written as numbers only when a double reads back to the identical decimal (else as text); no formulas; text beginning with `= + - @ \t \r` is prefixed with `'`. `export.test.ts` exports every dataset case and reads every amount back.

## Copilot tool interfaces (read-only, not wired to a model)

`getProcurementRequest`, `getEligibleOffers`, `compareSuppliers`, `calculateScenarios` (reruns the engine on a stored input with custom scenarios, stores nothing), `getSourceEvidence`, `explainMissingInformation`. Arguments are zod-validated; the workspace comes from the session only.

## Known limits

- Single award per line; no quantity splitting, no supplier capacity across lines, no lead-time optimization beyond the required-date filter.
- Delivery/fee terms are entered by a reviewer; extraction does not yet structure them.
- MOV and free-delivery thresholds do not trigger buying extra quantity.
- Spec verification compares normalized attribute values literally.
- Historical comparisons keep provisional product names as they were.
