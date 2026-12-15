# Commercial terms

A proposal describes one clause, with a verbatim excerpt, value span, row and cell IDs, locator, extraction method and flags. The extractor reads Czech and English segments. Ambiguous numbers remain unresolved. Explicit free delivery gives a known zero. An unconditional fee can also state that no free-delivery threshold exists. Silence leaves the amount unknown.

## Taxonomy and rules

The runtime contract lives in `src/lib/commercial/terms.ts`. All 20 types allow unresolved text. The structured forms are bounded Zod objects with a `kind` discriminator, decimal strings, enums and ISO dates. They cannot execute expressions.

| Types | Structured meaning |
| --- | --- |
| delivery_fee, handling_fee, order_fee | Money with optional below-order limit. Handling and order fees also allow explicit absence |
| free_delivery_threshold, minimum_order_value | Inclusive or strict money threshold, or explicit absence |
| minimum_order_quantity, packaging_requirement | Quantity and unit |
| quantity_discount, volume_discount | Percent and quantity or money breakpoint |
| vat_treatment | Inclusive or exclusive and optional rate |
| payment_terms, lead_time | Calendar or business days |
| early_payment_discount | Percent and days to pay |
| delivery_date, offer_validity | Calendar date |
| availability, stock_limitation | Stock state, optional quantity and unit |
| geographic_restriction, product_exclusion, supplier_condition | Text, unresolved or explicitly assessed as having no effect |

For example, the fee in “Doprava 150 Kč bez DPH” can be represented as

```json
{"rule":{"kind":"charge","amount":{"amount":"150","currency":"CZK","vat":"excl"},"below":null},"scope":{"level":"offer","sourceRowId":null,"text":null},"validity":{"from":null,"until":null}}
```

## Decision policy

`applyCommercialTerms` in `src/lib/commercial/resolve.ts` records policy `commercial-terms@2026-12-13.1` and the reason each source was applied or set aside.

1. **P1** Approved and corrected values are facts. Proposed and changed values await review. Rejected proposals have no effect.
2. **P2** Apply approved terms inside their inclusive validity window on the comparison date.
3. **P3** Offer, order and shipment scopes stay on that version. Supplier scope spans current offers from that supplier in the project. Product scope follows its row. Region and category restrictions need human interpretation.
4. **P4** Agreeing sources support one value. Keep the contributing citations.
5. **P5** A conflict leaves the slot unknown. Review the sources, correct, reject or narrow the scope to resolve it.
6. **P6** Manual offer terms, header and line values have equal standing with reviewed proposals.
7. **P7** Uncomputable restrictions, exceptions and conditional charges keep a result conditional. An unapplied discount can lower the price. Optional cash discounts and payment terms are informational.

Strict money thresholds currently add 0.01 in offer currency. Currency conversion may make that conservative. Business-day lead times have no calendar conversion.

## Review and provenance

Open **Obchodní podmínky** on the document. Check the original locator, excerpt, interpretation, scope, validity and flags. Treat instruction-like content as untrusted supplier text. Approve the proposal, correct the structured value or applicability, reject it, or reopen a decision. Corrections and rejections require a reason. The history shows actor, time, decision, corrections and notes. Reopening restores the proposal.

`POST /api/documents/[id]/terms` accepts runId, key, basis, action and optional note and value. The server validates the type, locks the version and appends an event. Invalid corrections return 400, an inaccessible source returns 404, and a stale run or basis returns 409. The latest sequence wins for the same key and basis. A changed proposal requires fresh review. Reprocessing does not rewrite saved comparisons. Recalculate to include later decisions.

Document deletion hides the original, its proposals and its passages from current reads. Audit rows, stored snapshots, vectors and private originals remain. Catalog entries may remain until the next matching sync.
