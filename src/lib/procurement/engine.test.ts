import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { caseInput, check, type Case } from "./dataset.ts";
import { compareOffers } from "./engine.ts";

const dataset = JSON.parse(readFileSync(new URL("../../../eval/procurement/scenarios.json", import.meta.url), "utf8")) as { cases: Case[] };
for (const c of dataset.cases)
  test(`${c.id} ${c.title}`, () => {
    const errors = check(c, compareOffers(caseInput(c)));
    assert.deepEqual(errors, []);
  });

test("the checker is not vacuous: wrong expectations are reported", () => {
  const c = structuredClone(dataset.cases.find((x) => x.id === "P08")!);
  const e = c.expected as Record<string, Record<string, Record<string, unknown>>>;
  e.scenarios.lowest.total = "345.01";
  e.scenarios.lowest.allocation = { L1: "B:b1", L2: "A:a2" };
  e.suppliers.C.category = "complete";
  e.savings.single_supplier = { absolute: "5.00", percent: "1.42" };
  assert.equal(check(c, compareOffers(caseInput(c))).length, 4);
});

// --- property-based tests over random cases (seeded, reproducible) -----------------

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomCase(seed: number): Case {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <T,>(xs: T[]) => xs[int(0, xs.length - 1)];
  const money = () => `${int(1, 400)}.${String(int(0, 99)).padStart(2, "0")}`;
  const charge = () => pick<"?" | null | string>(["?", null, null, String(int(50, 600))]);
  const lines = Array.from({ length: int(1, 3) }, (_, i) => ({ id: `L${i + 1}`, product: `P${i + 1}`, quantity: String(int(1, 120)), unit: pick(["ks", "m"] as const) }));
  const offers = Array.from({ length: int(1, 4) }, (_, i) => {
    const id = String.fromCharCode(65 + i);
    return {
      id, supplier: r() < 0.15 && i > 0 ? String.fromCharCode(64 + i) : id,
      delivery: charge(), freeFrom: pick<"?" | null | string>([null, null, String(int(200, 3000))]), orderFee: charge(), mov: pick<"?" | null | string>([null, null, "?", String(int(50, 2000))]),
      validUntil: pick(["2027-06-30", "2027-06-30", "?", "2026-12-01"]),
      lines: lines.filter(() => r() < 0.8).map((l, j) => ({
        id: `${id.toLowerCase()}${j + 1}`, product: l.product, price: r() < 0.05 ? null : money(), basis: `${pick(["1", "1", "10", "100"])} ${l.unit}`,
        vat: pick<"excl" | "incl" | "?">(["excl", "excl", "incl", "?"]), vatRate: r() < 0.7 ? "21" : undefined,
        packaging: r() < 0.3 ? `${pick(["5", "10", "50"])} ${l.unit}` : undefined, moq: r() < 0.2 ? String(int(1, 60)) : undefined,
        discounts: r() < 0.25 ? [[String(int(20, 150)), money()]] as [string, string][] : undefined,
        match: pick(["confirmed", "confirmed", "confirmed", "auto_linked", "pending"] as const),
      })),
    };
  });
  return { id: `R${seed}`, title: "random", covers: [], why: "", offers, request: { lines, maxSuppliers: pick([null, null, 1, 2]) }, expected: {} } as unknown as Case;
}

const shuffle = <T,>(xs: T[], r: () => number) => xs.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

test("properties on 400 random cases: determinism, constraints, reconciliation, unknowns never shown as verified gains", async () => {
  const { add, compare } = await import("../../server/pipeline/numbers.ts");
  for (let seed = 1; seed <= 400; seed++) {
    const c = randomCase(seed);
    const input = caseInput(c);
    const result = compareOffers(input);
    // Determinism and order independence: same facts in another order give the identical result.
    const r = rng(seed * 7);
    const shuffled = { ...input, offers: shuffle(input.offers, r), lines: shuffle(input.lines, r) };
    assert.deepEqual(compareOffers(shuffled), result, `seed ${seed}: order independence`);
    for (const s of result.scenarios) {
      if (!s.totals) { assert.equal(s.allocation.length, 0); continue; }
      // Each request line exactly once, from an option that the line comparison lists as eligible.
      assert.deepEqual(s.allocation.map((a) => a.requestLineId).sort(), input.request.lines.map((l) => l.id).sort(), `seed ${seed} ${s.id}`);
      for (const a of s.allocation) {
        const line = result.lines.find((l) => l.requestLineId === a.requestLineId)!;
        assert.ok(!line.excluded.some((x) => x.offerLineId === a.optionKey.split("|")[1]), `seed ${seed}: excluded offer allocated`);
        assert.ok(compare(a.quantity, line.quantity) >= 0, `seed ${seed}: requested quantity covered`);
        const offer = input.offers.find((o) => o.id === a.offerId)!;
        assert.ok(!input.request.excludedSupplierIds.includes(offer.supplierId));
      }
      if (s.spec.maxSuppliers !== null) assert.ok(s.supplierIds.length <= s.spec.maxSuppliers, `seed ${seed}: supplier limit`);
      // Reconciliation: total = goods + delivery + fees, goods = Σ allocated line totals.
      assert.equal(s.totals.goods, s.allocation.reduce((sum, a) => add(sum, a.total), "0.00").replace(/^(\d+)$/, "$1.00"), `seed ${seed}: goods`);
      assert.equal(compare(add(add(s.totals.goods, s.totals.delivery), s.totals.fees), s.totals.total), 0, `seed ${seed}: total`);
      // A lower bound is never above the verified total; "verified" never coexists with a cheaper possibility.
      if (s.optimistic) assert.ok(compare(s.optimistic.total, s.totals.total) < 0, `seed ${seed}: optimistic below`);
      if (s.verification === "verified") assert.ok(!s.optimistic && s.unboundedOptions === 0 && !s.conditions.length, `seed ${seed}: verified means nothing unknown could win`);
    }
  }
});
