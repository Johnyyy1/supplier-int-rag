// Question-to-result verification without a database: what a money question asks
// for, which tool values may answer it, how non-final values are displayed, and
// the commercial conflict policy. Covers the four M5.1 incorrect-amount failures
// (a correct value for a different question) as targeted regressions.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Fact, FinancialSemantics } from "../../lib/copilot/types.ts";
import type { SupplierResult } from "../../lib/procurement/terms.ts";
import { FactLedger, supplierFacts, type ComparisonMeta } from "./facts.ts";
import { mismatch, resolveIntent } from "./intent.ts";
import { conflictWarnings } from "./conflicts.ts";
import { findConflicts } from "../retrieval/documents.ts";

const [ELMAT, OEZ, KABELY] = ["s-elmat", "s-oez", "s-kabely"];
const meta: ComparisonMeta = {
  comparisonId: "c-now", requestId: "r", requestVersion: 2, projectId: "p", asOf: "2026-12-15", createdAt: "2026-12-15T10:00:00Z", latest: true, currency: "CZK", basis: "net",
  suppliers: new Map([[ELMAT, "ELMAT"], [OEZ, "OEZ Direct"], [KABELY, "Kabely Europe"]]),
  lines: new Map([
    ["l-breaker", { description: "Jistič B16/1", unit: "ks", quantity: "20", productId: "p1" }],
    ["l-cable", { description: "Kabel CYKY-J 3x2,5", unit: "m", quantity: "200", productId: "p2" }],
    ["l-socket", { description: "Zásuvka Tango", unit: "ks", quantity: "10", productId: "p3" }],
  ]),
};
const intent = (q: string, ref?: { supplierId: string; supplierName: string }) => resolveIntent(q, /[ěščřžýáíéůúťďň]/i.test(q) ? "cs" : "en", meta, ref);

const none = { maxSuppliers: null, excludeSupplierIds: [], onlySupplierIds: null, quantityOverrides: [] };
const sem = (s: Partial<FinancialSemantics> & Pick<FinancialSemantics, "valueKind">): FinancialSemantics => ({
  requestId: "r", requestVersion: 2, comparisonId: "c-now", comparisonAsOf: "2026-12-15", snapshot: "latest", supplierIds: [], currency: "CZK", vat: "net", priceBasis: "purchase",
  coverage: { lines: 3, of: 3 }, included: ["goods", "delivery", "fees"], excluded: [], missing: [], calculation: "verified", optimality: "optimal", constraints: null, ...s,
});
const money = (value: string, s: FinancialSemantics): Fact => ({ id: "F1", kind: "money", label: "x", value, display: value, currency: "CZK", authority: "authoritative", tool: "t", operationId: "op", scope: {}, semantics: s });
// The values the M5.1 scripted planner showed, and the ones that answer each question.
const elmatTotal = money("7850.00", sem({ valueKind: "supplier_total", supplierIds: [ELMAT], optimality: "not_optimized" }));
const optimum = money("7750.00", sem({ valueKind: "optimized_total", supplierIds: [OEZ, ELMAT], constraints: none }));
const maxTwo = money("7750.00", sem({ valueKind: "optimized_total", supplierIds: [OEZ, ELMAT], constraints: { ...none, maxSuppliers: 2 } }));
const forty = money("9650.00", sem({ valueKind: "optimized_total", supplierIds: [OEZ, ELMAT], snapshot: "recalculated", constraints: { ...none, quantityOverrides: [{ requestLineId: "l-breaker", quantity: "40" }] } }));
const delta = money("100.00", sem({ valueKind: "difference", snapshot: "recalculated" }));
const oezPartial = money("1900.00", sem({ valueKind: "partial_supplier_subtotal", supplierIds: [OEZ], coverage: { lines: 1, of: 3 }, optimality: "not_optimized" }));

test("the four M5.1 incorrect amounts: a correct single-supplier total does not answer these questions", () => {
  const cases: [string, Fact][] = [
    ["What is the lowest verified total for this request if we split the order?", optimum],
    ["Jaká je nejlevnější varianta s nejvýše dvěma dodavateli?", maxTwo],
    ["Kolik zaplatíme v optimální variantě, když objednáme 40 ks jističů místo 20?", forty],
    ["Jak se změnila celková cena oproti minulému porovnání?", delta],
  ];
  for (const [question, right] of cases) {
    const i = intent(question);
    assert.notEqual(mismatch(i, elmatTotal), null, `${question}: ELMAT's complete total must be rejected`);
    assert.equal(mismatch(i, right), null, `${question}: the matching value is shown`);
  }
  assert.equal(mismatch(intent("Kolik zaplatíme v optimální variantě, když objednáme 40 ks jističů místo 20?"), optimum)?.startsWith("quantity"), true, "the optimum for 20 pieces does not answer 40");
  assert.equal(mismatch(intent("Jak se změnila celková cena oproti minulému porovnání?"), optimum), "value_kind", "a current total is not a change");
});

test("intent: targets, constraints and the distinctions that change money", () => {
  const i = (q: string) => { const x = intent(q); return [x.target, x.constraints.maxSuppliers, x.constraints.excludeSupplierIds, x.constraints.quantityOverrides.map((o) => `${o.requestLineId}=${o.quantity}`), x.supplierIds, x.requestLineIds, x.vat]; };
  assert.deepEqual(i("Který dodavatel má nejnižší ověřenou celkovou cenu?"), ["supplier_total", null, [], [], [], [], null]);
  assert.deepEqual(i("Jaká je nejlevnější kombinace dodavatelů?"), ["optimized_total", null, [], [], [], [], null]);
  assert.deepEqual(i("Kolik stojí nejlevnější nákup od nejvýše tří dodavatelů?"), ["optimized_total", 3, [], [], [], [], null]);
  assert.deepEqual(i("A co když chceme jen jednoho dodavatele?"), ["optimized_total", 1, [], [], [], [], null]);
  assert.deepEqual(i("Spočítej nejlevnější nákup bez dodavatele OEZ Direct."), ["optimized_total", null, [OEZ], [], [], [], null]);
  assert.deepEqual(i("What is the cheapest purchase if we do not buy anything from ELMAT?"), ["optimized_total", null, [ELMAT], [], [], [], null]);
  assert.deepEqual(i("Kolik zaplatíme, když kabelu bude 300 m místo 200 m?"), ["optimized_total", null, [], ["l-cable=300"], [], ["l-cable"], null]);
  assert.deepEqual(i("Kolik stojí kabel CYKY u ELMAT?"), ["line_price", null, [], [], [ELMAT], ["l-cable"], null]);
  assert.deepEqual(i("Kolik činí doprava u ELMAT?"), ["delivery", null, [], [], [ELMAT], [], null]);
  assert.deepEqual(i("What is the total for buying everything from ELMAT, including delivery?"), ["supplier_total", null, [], [], [ELMAT], [], null]);
  assert.deepEqual(i("Kolik stál jistič v předchozím porovnání?"), ["historical_value", null, [], [], [], ["l-breaker"], null]);
  assert.deepEqual(i("Kolik ušetříme rozdělením nákupu?"), ["savings", null, [], [], [], [], null]);
  assert.deepEqual(i("Kolik ušetříme skontem při platbě do 10 dnů?")[0], "payment_discount");
  assert.deepEqual(i("Kolik bude stát nejlevnější varianta včetně DPH?"), ["optimized_total", null, [], [], [], [], "gross"]);
  assert.deepEqual(i("Kolik stojí nákup bez DPH?").slice(2, 3), [[]], "'bez DPH' is a VAT basis, not an exclusion");
  // Not money questions: only grounding is checked.
  for (const q of ["Jaké jsou dodací podmínky?", "Proč byla vyloučena nabídka jističe od Kabely Europe?", "What are ELMAT's payment terms?", "Kolik stojí kabely?"])
    assert.ok(intent(q).target === null || q === "Kolik stojí kabely?", q);
  assert.deepEqual(intent("Kolik stojí kabely?").supplierIds, [], "'kabely' (cables) is not the supplier Kabely Europe");
});

test("intent: open money interpretations are asked about, unanswerable ones abstain", () => {
  assert.ok(intent("A kolik to bude, když jich objednáme 50?").clarification, "which line?");
  assert.ok(intent("Kolik by to stálo bez toho dražšího dodavatele?").clarification, "which supplier?");
  assert.ok(intent("Vyřaď toho dodavatele").clarification);
  assert.equal(intent("Vyřaď druhého dodavatele", { supplierId: OEZ, supplierName: "OEZ Direct" }).constraints.excludeSupplierIds[0], OEZ, "a resolved ordinal is the exclusion");
  assert.match(intent("Kolik zaplatíme, když objednáme 40 ks jističů místo 30?").clarification!.question, /20 ks/, "the stated old quantity contradicts the request");
  assert.ok(intent("Kolik zaplatíme za 40 m jističů?").clarification, "unit does not fit the line");
  assert.equal(intent("Kolik stojí kabel bez dopravy?").clarification, null, "'without delivery' excludes no supplier");
  assert.equal(intent("Kolik stojí u ELMAT jistič C32/3?").unanswerable?.reason, "unknown_product");
  assert.equal(intent("Kolik stojí jistič B16?").unanswerable, null, "B16 is in the request");
  assert.equal(intent("Jak se budou vyvíjet ceny kabelů příští rok?").unanswerable?.reason, "forecast");
  assert.equal(mismatch(intent("Jak se budou vyvíjet ceny kabelů příští rok?"), optimum), "forecast");
});

test("relevance: scope, partial coverage, snapshot, VAT basis and constraints", () => {
  const which = intent("Který dodavatel má nejnižší ověřenou celkovou cenu?");
  assert.equal(mismatch(which, elmatTotal), null);
  assert.equal(mismatch(which, oezPartial), "value_kind", "a partial sum never answers 'which supplier is cheapest'");
  assert.equal(mismatch(which, optimum), "constraints", "a two-supplier allocation is not a single supplier's price");
  const oez = intent("Kolik by stál celý nákup jen u OEZ Direct?");
  assert.equal(mismatch(oez, oezPartial), null, "may be shown, labeled as partial");
  assert.equal(mismatch(oez, elmatTotal), "supplier", "another supplier's total does not answer it");
  const old = money("7650.00", sem({ valueKind: "historical_total", snapshot: "historical", constraints: none }));
  assert.equal(mismatch(intent("Jaká je nejlevnější kombinace dodavatelů?"), old), "historical_snapshot");
  assert.equal(mismatch(intent("Kolik bude stát nejlevnější varianta včetně DPH?"), optimum), "vat_basis");
  // Looser constraints are acceptable only when the verified optimum already satisfies them.
  assert.equal(mismatch(intent("Jaká je nejlevnější varianta s nejvýše dvěma dodavateli?"), optimum), null);
  assert.equal(mismatch(intent("A co když chceme jen jednoho dodavatele?"), optimum), "constraints");
  assert.equal(mismatch(intent("Spočítej nejlevnější kombinaci bez Kabely Europe."), optimum), null);
  assert.equal(mismatch(intent("Spočítej nejlevnější kombinaci bez ELMAT."), optimum), "constraints");
  const conditional = money("7750.00", sem({ valueKind: "conditional_total", calculation: "conditional", supplierIds: [OEZ, ELMAT], constraints: none }));
  assert.equal(mismatch(intent("Jaká je nejlevnější varianta s nejvýše dvěma dodavateli?"), conditional), "constraints", "an unverified optimum proves nothing about other constraints");
  const line = money("5000.00", sem({ valueKind: "line_total", supplierIds: [ELMAT], requestLineId: "l-cable" }));
  assert.equal(mismatch(intent("Kolik stojí kabel CYKY u ELMAT?"), line), null);
  assert.equal(mismatch(intent("Kolik stojí kabel CYKY u ELMAT?"), elmatTotal), "value_kind");
  assert.equal(mismatch(intent("Kolik stojí jistič B16 u ELMAT?"), line), "line");
  assert.equal(mismatch(null, elmatTotal), null, "no intent: grounding only");
});

test("display states what a value is not: partial, lower bound, conditional, historical", () => {
  const supplier = (over: Partial<SupplierResult>): SupplierResult => ({
    offerId: "o", supplierId: OEZ, supplierName: "OEZ Direct", filename: "f", category: "partial", coveredLineIds: ["l-breaker"], missingLineIds: ["l-cable", "l-socket"], allocation: [],
    goods: { state: "known", value: "1900.00" }, delivery: { state: "known", value: "0.00" }, orderFee: { state: "known", value: "0.00" }, total: { state: "known", value: "1900.00" },
    knownTotal: "1900.00", minimumOrderValue: { state: "unknown", missing: [] }, rank: null, missing: [], ...over,
  });
  const cs = new FactLedger("cs");
  const [partial] = cs.add("compareSuppliers", "op", supplierFacts([supplier({})], meta, "cs")).added;
  assert.equal(partial.semantics!.valueKind, "partial_supplier_subtotal");
  assert.equal(partial.display.replace(/\s/g, " "), "1 900,00 CZK (jen 1 z 3 položek)");
  const en = new FactLedger("en");
  const unknown = supplier({ supplierId: KABELY, supplierName: "Kabely Europe", total: { state: "unknown", missing: [] }, delivery: { state: "unknown", missing: [] }, knownTotal: "11875.00" });
  const [lower] = en.add("compareSuppliers", "op", supplierFacts([unknown], meta, "en")).added;
  assert.deepEqual([lower.semantics!.valueKind, lower.semantics!.calculation, lower.semantics!.excluded], ["partial_supplier_subtotal", "lower_bound", ["delivery"]]);
  assert.equal(lower.display.replace(/\s/g, " "), "11,875.00 CZK (1 of 3 lines only; lower bound, not an achievable price)");
  const [old] = new FactLedger("en").add("compareSuppliers", "op", supplierFacts([supplier({ coveredLineIds: ["l-breaker", "l-cable", "l-socket"], missingLineIds: [], category: "complete" })], { ...meta, latest: false }, "en")).added;
  assert.deepEqual([old.semantics!.valueKind, old.display.replace(/\s/g, " ")], ["supplier_total", "1,900.00 CZK (earlier comparison as of 2026-12-15)"]);
});

test("conflict policy: approved facts stay authoritative, proposals stay provisional, wording alone is no conflict", () => {
  const term = (id: string, status: string, rule: object, extra: object = {}) => ({
    id, status, rule, supplierId: ELMAT, type: "payment_terms", documentVersionId: "v1", scope: { level: "supplier" }, validity: { from: null, until: null }, ...extra,
  }) as unknown as Parameters<typeof findConflicts>[0][number];
  const days = (n: number) => ({ kind: "days", days: n, dayKind: "calendar" });
  const approved14 = term("a14", "approved", days(14)), approved30 = term("a30", "corrected", days(30));
  const proposed14 = term("p14", "proposed", days(14)), proposed30 = term("p30", "proposed", days(30)), text = term("t", "proposed", { kind: "text", effect: "unresolved" });

  assert.deepEqual(findConflicts([approved14, approved30]), { conflicts: [["a14", "a30"]], possible: [{ kind: "approved", ids: ["a14", "a30"] }] });
  assert.deepEqual(findConflicts([proposed14, proposed30]), { conflicts: [], possible: [{ kind: "provisional", ids: ["p14", "p30"] }] }, "proposals never become a confirmed conflict or value");
  assert.deepEqual(findConflicts([proposed30, approved14]).possible, [{ kind: "approved_vs_provisional", ids: ["a14", "p30"] }], "the approved side is named first");
  assert.deepEqual(findConflicts([proposed30, approved14]).conflicts, [], "a proposal cannot unsettle an approved fact");
  assert.deepEqual(findConflicts([approved14, proposed14, text]).possible, [], "same value or free text: not material");
  assert.deepEqual(findConflicts([approved14, { ...proposed30, status: "rejected" } as typeof proposed30]).possible, [], "rejected proposals are ignored");
  assert.deepEqual(findConflicts([approved14, { ...proposed30, supplierId: OEZ } as typeof proposed30]).possible, [], "other supplier");
  assert.deepEqual(findConflicts([approved14, { ...proposed30, type: "lead_time" } as typeof proposed30]).possible, [], "other term type");

  const q = (status: string, quote: string) => ({ status, value: "", quote });
  const { conflicts, nextSteps } = conflictWarnings([
    { kind: "provisional", type: "payment_terms", supplierName: "ELMAT", terms: [q("proposed", "Splatnost faktur 14 dní."), q("proposed", "Splatnost 30 dní od data dodání.")] },
    { kind: "approved_vs_provisional", type: "payment_terms", supplierName: "ELMAT", terms: [q("approved", "14 dní"), q("proposed", "30 dní")] },
  ], "cs");
  assert.match(conflicts[0], /^Možný rozpor – Splatnost \(ELMAT\): neověřené návrhy „Splatnost faktur 14 dní.“ a „Splatnost 30 dní od data dodání.“ si odporují. Žádný z nich není potvrzená podmínka/);
  assert.match(conflicts[1], /schválená podmínka „14 dní“ zůstává platná; neověřený návrh „30 dní“ se od ní liší/);
  assert.equal(nextSteps.length, 1, "human review is requested once");
});
