import assert from "node:assert/strict";
import { test } from "node:test";
import { caseInput, type Case } from "../procurement/dataset.ts";
import { compareOffers } from "../procurement/engine.ts";
import type { EngineInput } from "../procurement/terms.ts";
import { applyCommercialTerms } from "./resolve.ts";
import { checkTermValue, type Rule, type StoredTerm, type TermStatus, type TermType } from "./terms.ts";

// Two suppliers, one line of 10 ks. A: 100 CZK/ks, B: 104 CZK/ks. Order-level terms start unknown ("?").
const base = (): Case => ({
  id: "T", title: "terms", covers: [], why: "", expected: {},
  request: { lines: [{ id: "L1", product: "P1", quantity: "10", unit: "ks" }, { id: "L2", product: "P2", quantity: "10", unit: "ks" }] },
  offers: [
    { id: "A", delivery: "?", freeFrom: "?", orderFee: null, mov: null, lines: [{ id: "r1", product: "P1", price: "100", vat: "excl" }, { id: "r2", product: "P2", price: "10", vat: "excl" }] },
    { id: "B", delivery: null, freeFrom: null, orderFee: null, mov: null, lines: [{ id: "r1", product: "P1", price: "104", vat: "excl" }, { id: "r2", product: "P2", price: "10", vat: "excl" }] },
  ],
});

let seq = 0;
function term(offer: string, type: TermType, rule: Rule, opts: { status?: TermStatus; scope?: StoredTerm["scope"]; validity?: StoredTerm["validity"]; flags?: StoredTerm["flags"]; supplier?: string; version?: string } = {}): StoredTerm {
  const value = { rule, scope: opts.scope ?? { level: "offer", sourceRowId: null, text: null }, validity: opts.validity ?? { from: null, until: null } };
  assert.ok(checkTermValue(type, value).ok, `fixture term must be valid: ${JSON.stringify(checkTermValue(type, value))}`);
  const id = `t${++seq}`;
  return {
    id, key: id, type, ...value, proposed: value, status: opts.status ?? "approved", method: "deterministic", flags: opts.flags ?? [],
    documentVersionId: opts.version ?? offer, documentId: `doc-${opts.version ?? offer}`, supplierId: opts.supplier ?? offer, runId: "run",
    source: { cellIds: ["r9c0"], rowIds: ["r9"], locator: "Strana 1", excerpt: `${type} excerpt`, value: "x" },
    reviewedBy: "reviewer", reviewedAt: "2026-12-13T10:00:00Z", note: null,
  };
}
const czk = (amount: string) => ({ amount, currency: "CZK" as const, vat: "excl" as const });

function run(c: Case, terms: StoredTerm[]) {
  const input = caseInput(c);
  const out: EngineInput = { ...input, offers: [], lines: input.lines };
  for (const offer of input.offers) {
    const applied = applyCommercialTerms(offer, out.lines, terms, input.asOf);
    out.offers.push(applied.offer);
    out.lines = applied.lines;
  }
  return { input: out, result: compareOffers(out) };
}

test("no extracted terms: input and result are unchanged (old comparisons keep their hash)", () => {
  const input = caseInput(base());
  const { input: out } = run(base(), []);
  assert.deepEqual(out, input);
});

test("approved delivery fee with a free-delivery limit becomes a verified total with term provenance", () => {
  const terms = [term("A", "delivery_fee", { kind: "charge", amount: czk("350"), below: czk("10000") })];
  const { input, result } = run(base(), terms);
  const a = input.offers.find((o) => o.id === "A")!;
  assert.equal(a.deliveryFee.state, "known");
  assert.equal(a.deliveryFee.state === "known" && a.deliveryFee.provenance.kind, "commercial_term");
  assert.deepEqual(a.freeDeliveryFrom.state === "known" && a.freeDeliveryFrom.value, { amount: "10000", vat: "excl", vatRate: null });
  // A: 1000 + 100 + 350 delivery = 1450 > B: 1040 + 100 = 1140.
  const lowest = result.scenarios.find((s) => s.id === "lowest")!;
  assert.equal(lowest.verification, "verified");
  assert.equal(lowest.totals?.total, "1140.00");
  assert.deepEqual(result.suppliers.find((s) => s.offerId === "A")!.delivery, { state: "known", value: "350.00" });
});

test("an incorrect extraction changes the winner: free delivery (0) vs a 350 CZK fee", () => {
  const free = run(base(), [term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null })]).result;
  const paid = run(base(), [term("A", "delivery_fee", { kind: "charge", amount: czk("350"), below: null }), term("A", "free_delivery_threshold", { kind: "none" })]).result;
  assert.deepEqual(free.scenarios[0].supplierIds, ["A"]);
  assert.equal(free.scenarios[0].totals?.total, "1100.00");
  assert.deepEqual(paid.scenarios[0].supplierIds, ["B"]);
});

test("explicit zero delivery is known; an unstated fee stays unknown and is never zero", () => {
  const zero = run(base(), [term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null })]).input.offers[0];
  assert.deepEqual(zero.deliveryFee.state === "known" && zero.deliveryFee.value, { amount: "0", vat: "excl", vatRate: null });
  const none = run(base(), [term("A", "payment_terms", { kind: "days", days: 14, dayKind: "calendar" })]);
  assert.equal(none.input.offers[0].deliveryFee.state, "unknown");
  assert.ok(none.result.suppliers.find((s) => s.offerId === "A")!.missing.some((m) => m.code === "delivery_fee_unknown"));
});

test("proposed terms are not facts: the value waits for review and the result says so", () => {
  const { input, result } = run(base(), [term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null }, { status: "proposed" })]);
  const a = input.offers[0];
  assert.deepEqual([a.deliveryFee.state, a.deliveryFee.state === "unknown" && a.deliveryFee.reason], ["unknown", "pending_review"]);
  const m = result.suppliers.find((s) => s.offerId === "A")!.missing.find((x) => x.code === "delivery_fee_unknown")!;
  assert.equal(m.reason, "pending_review");
  assert.match(m.message, /čeká na schválení/);
  assert.ok(result.summary.warnings.some((w) => w.includes("čeká na kontrolu")));
});

test("rejected and changed terms are not applied", () => {
  const rejected = run(base(), [term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null }, { status: "rejected" })]).input.offers[0];
  assert.equal(rejected.deliveryFee.state === "unknown" && rejected.deliveryFee.reason, "not_stated");
  const changed = run(base(), [term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null }, { status: "changed" })]).input.offers[0];
  assert.equal(changed.deliveryFee.state === "unknown" && changed.deliveryFee.reason, "pending_review");
});

test("expired and not-yet-valid terms do not apply to the current comparison", () => {
  const terms = [
    term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null }, { validity: { from: null, until: "2026-06-30" } }),
    term("A", "delivery_fee", { kind: "charge", amount: czk("990"), below: null }, { validity: { from: "2027-01-01", until: null } }),
  ];
  const { input } = run(base(), terms);
  assert.equal(input.offers[0].deliveryFee.state, "unknown");
  assert.deepEqual(input.offers[0].commercialTerms!.facts.map((f) => f.reason).sort(), ["expired", "not_yet_valid"]);
});

test("general supplier policy vs a specific offer: disagreement is a conflict, not a silent winner", () => {
  // Policy document (another version of supplier A): free delivery from 10 000. Offer: mandatory 500, no free delivery.
  const terms = [
    term("A", "free_delivery_threshold", { kind: "threshold", amount: czk("10000"), comparator: "gte" }, { scope: { level: "supplier", sourceRowId: null, text: null }, version: "policy-A", supplier: "A" }),
    term("A", "delivery_fee", { kind: "charge", amount: czk("500"), below: null }),
    term("A", "free_delivery_threshold", { kind: "none" }),
  ];
  const { input, result } = run(base(), terms);
  const a = input.offers[0];
  assert.equal(a.deliveryFee.state, "known");
  assert.deepEqual([a.freeDeliveryFrom.state, a.freeDeliveryFrom.state === "unknown" && a.freeDeliveryFrom.reason], ["unknown", "conflicting"]);
  assert.ok(a.commercialTerms!.facts.filter((f) => f.reason === "conflict").length === 2);
  assert.ok(result.summary.warnings.some((w) => w.includes("odporuje")));
});

test("a later policy that changes the threshold conflicts unless validity periods separate them", () => {
  const supplierScope = { level: "supplier" as const, sourceRowId: null, text: null };
  const overlapping = [
    term("A", "free_delivery_threshold", { kind: "threshold", amount: czk("10000"), comparator: "gte" }, { scope: supplierScope, version: "p1", supplier: "A" }),
    term("A", "free_delivery_threshold", { kind: "threshold", amount: czk("15000"), comparator: "gte" }, { scope: supplierScope, version: "p2", supplier: "A" }),
  ];
  assert.equal(run(base(), overlapping).input.offers[0].freeDeliveryFrom.state === "unknown" && run(base(), overlapping).input.offers[0].freeDeliveryFrom.reason, "conflicting");
  const separated = [
    term("A", "free_delivery_threshold", { kind: "threshold", amount: czk("10000"), comparator: "gte" }, { scope: supplierScope, version: "p1", supplier: "A", validity: { from: null, until: "2026-12-31" } }),
    term("A", "free_delivery_threshold", { kind: "threshold", amount: czk("15000"), comparator: "gte" }, { scope: supplierScope, version: "p2", supplier: "A", validity: { from: "2027-01-01", until: null } }),
  ];
  const free = run(base(), separated).input.offers[0].freeDeliveryFrom;
  assert.equal(free.state === "known" && free.value?.amount, "10000");
});

test("a supplier-scope term never reaches another supplier's offer", () => {
  const t = term("A", "delivery_fee", { kind: "charge", amount: czk("5000"), below: null }, { scope: { level: "supplier", sourceRowId: null, text: null }, version: "policy-A", supplier: "A" });
  const { input } = run(base(), [t]);
  assert.equal(input.offers.find((o) => o.id === "B")!.deliveryFee.state === "known" && input.offers.find((o) => o.id === "B")!.deliveryFee.provenance.kind, "offer_terms");
});

test("manual (M2.1) terms and an approved extraction that disagree are a conflict", () => {
  const c = base();
  c.offers[1].delivery = "200";
  const { input } = run(c, [term("B", "delivery_fee", { kind: "charge", amount: czk("250"), below: null })]);
  const b = input.offers.find((o) => o.id === "B")!;
  assert.equal(b.deliveryFee.state === "unknown" && b.deliveryFee.reason, "conflicting");
  assert.match((b.deliveryFee as { detail: string }).detail, /200 CZK bez DPH \(zadáno ručně\) × 250 CZK bez DPH/);
});

test("a product discount applies only to its own line, never to the whole order", () => {
  const c = base();
  c.request.lines[0].quantity = "100";
  const t = term("A", "quantity_discount", { kind: "discount", percent: "5", fromQuantity: { quantity: "100", unit: "ks" }, fromAmount: null }, { scope: { level: "product", sourceRowId: "r1", text: null } });
  const { input } = run(c, [t, term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null })]);
  const [l1, l2] = input.lines.filter((l) => l.offerId === "A");
  assert.deepEqual(l1.discounts.map((d) => [d.fromQuantity, d.unitPrice]), [["100", "95"]]);
  assert.deepEqual(l2.discounts, []);
  const result = compareOffers(input);
  // 100 × 95 + 10 × 10 = 9600 (the 5 % is not applied to line 2).
  assert.equal(result.scenarios[0].totals?.total, "9600.00");
});

test("an order-value discount the engine cannot compute keeps results conditional", () => {
  const c = base();
  c.offers[0].delivery = null;
  c.offers[0].freeFrom = null;
  const t = term("B", "volume_discount", { kind: "discount", percent: "10", fromQuantity: null, fromAmount: czk("1000") });
  const { result } = run(c, [t]);
  const lowest = result.scenarios[0];
  assert.deepEqual(lowest.supplierIds, ["A"]);
  assert.equal(lowest.verification, "conditional");
  assert.ok(lowest.conditions.some((m) => m.mayLower && m.termIds?.includes(t.id)));
});

test("restrictions and category scopes stay visible conditions; a reviewer can mark one as no effect", () => {
  const c = base();
  c.offers[1].lines.forEach((l) => (l.price = "1"));
  const geo = term("B", "geographic_restriction", { kind: "text", effect: "unresolved" });
  const cat = term("B", "delivery_fee", { kind: "charge", amount: czk("99"), below: null }, { scope: { level: "category", sourceRowId: null, text: "kabely" } });
  const conditional = run(c, [geo, cat]).result.scenarios[0];
  assert.equal(conditional.verification, "conditional");
  assert.deepEqual(conditional.conditions.map((m) => m.code).sort(), ["term_scope_unresolved", "term_unresolved"]);
  const assessed = run(c, [term("B", "geographic_restriction", { kind: "text", effect: "no_effect" }, { status: "corrected" })]).result.scenarios[0];
  assert.equal(assessed.verification, "verified");
});

test("an approved term with an exception in its clause stays conditional until corrected", () => {
  const c = base();
  c.offers[0].freeFrom = null;
  const t = (status: TermStatus) => term("A", "delivery_fee", { kind: "charge", amount: czk("0"), below: null }, { flags: ["exception_present"], status });
  assert.equal(run(c, [t("approved")]).result.scenarios[0].verification, "conditional");
  assert.equal(run(c, [t("corrected")]).result.scenarios[0].verification, "verified");
});

test("line-level: a packaging term that contradicts the row is a conflict on that line", () => {
  const c = base();
  c.offers[0].delivery = null;
  c.offers[0].freeFrom = null;
  c.offers[0].lines[0].packaging = "10 ks";
  const t = term("A", "packaging_requirement", { kind: "quantity", quantity: "12", unit: "ks" }, { scope: { level: "product", sourceRowId: "r1", text: null } });
  const { input, result } = run(c, [t]);
  const line = input.lines.find((l) => l.id === "A:r1")!;
  assert.equal(line.packaging.state === "unknown" && line.packaging.reason, "conflicting");
  const lowest = result.scenarios[0];
  assert.deepEqual(lowest.supplierIds, ["A"]);
  assert.equal(lowest.verification, "conditional");
  assert.ok(lowest.conditions.some((m) => m.code === "term_conflict" && m.offerLineId === "A:r1"));
});

test("currency or VAT the offer cannot carry: the term is not applied and the reason is visible", () => {
  const eur = term("A", "delivery_fee", { kind: "charge", amount: { amount: "20", currency: "EUR", vat: "excl" }, below: null });
  const { input } = run(base(), [eur]);
  assert.equal(input.offers[0].deliveryFee.state, "unknown");
  assert.ok(input.offers[0].conditions!.some((m) => /EUR, nabídka v CZK/.test(m.message)));
});

test("rule validation refuses expressions, signs and out-of-range values", () => {
  const value = (rule: unknown) => ({ rule, scope: { level: "offer", sourceRowId: null, text: null }, validity: { from: null, until: null } });
  for (const amount of ["1000*0", "-5", "1e3", "350 ", "=SUM(A1)", "eval(1)"])
    assert.equal(checkTermValue("delivery_fee", value({ kind: "charge", amount: { amount, currency: "CZK", vat: "excl" }, below: null })).ok, false, amount);
  assert.equal(checkTermValue("delivery_fee", value({ kind: "charge", amount: { amount: "350", currency: "CZK", vat: "excl" }, below: null, expr: "x" })).ok, false);
  assert.equal(checkTermValue("quantity_discount", value({ kind: "discount", percent: "150", fromQuantity: null, fromAmount: null })).ok, false);
  assert.equal(checkTermValue("payment_terms", value({ kind: "charge", amount: { amount: "1", currency: null, vat: null }, below: null })).ok, false);
  assert.equal(checkTermValue("offer_validity", value({ kind: "date", date: "2026-02-30" })).ok, false);
});

test("resolution is deterministic regardless of term order", () => {
  const terms = [
    term("A", "delivery_fee", { kind: "charge", amount: czk("350"), below: czk("10000") }),
    term("A", "geographic_restriction", { kind: "text", effect: "unresolved" }),
    term("A", "payment_terms", { kind: "days", days: 30, dayKind: "calendar" }),
  ];
  assert.deepEqual(run(base(), terms).input, run(base(), [...terms].reverse()).input);
});
