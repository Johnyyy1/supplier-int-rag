import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { caseInput, type Case } from "./dataset.ts";
import { compareOffers } from "./engine.ts";
import type { ComparisonResult } from "./terms.ts";

const dataset = JSON.parse(readFileSync(new URL("../../../eval/procurement/scenarios.json", import.meta.url), "utf8")) as { cases: Case[] };
const offerLineOf = (key: string) => key.split("|")[1];

/** Checks only the keys a case states. Returns a list of mismatches (empty = pass). */
export function check(c: Case, result: ComparisonResult): string[] {
  const errors: string[] = [];
  const eq = (path: string, actual: unknown, expected: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push(`${c.id} ${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  };
  const exp = c.expected as Record<string, Record<string, Record<string, unknown> | null>>;
  for (const [lineId, e] of Object.entries(exp.lines ?? {})) {
    const line = result.lines.find((l) => l.requestLineId === lineId)!;
    if (!e) continue;
    if ("lowest" in e) eq(`lines.${lineId}.lowest`, line.lowest.state, e.lowest);
    if ("lowestTotal" in e) eq(`lines.${lineId}.lowestTotal`, "total" in line.lowest ? line.lowest.total : null, e.lowestTotal);
    if ("lowestOffers" in e) eq(`lines.${lineId}.lowestOffers`, "optionKeys" in line.lowest ? line.lowest.optionKeys.map(offerLineOf).sort() : [], e.lowestOffers);
    if ("lowestUnitPrice" in e) eq(`lines.${lineId}.lowestUnitPrice`, line.lowestUnitPrice.map(offerLineOf).sort(), e.lowestUnitPrice);
    for (const [ol, total] of Object.entries((e.options ?? {}) as Record<string, string>)) {
      const o = line.options.find((x) => x.offerLineId === ol);
      eq(`lines.${lineId}.options.${ol}`, o?.total.state === "known" ? o.total.value : o?.total.state ?? "absent", total);
    }
    for (const [ol, q] of Object.entries((e.quantities ?? {}) as Record<string, string>)) eq(`lines.${lineId}.quantities.${ol}`, line.options.find((x) => x.offerLineId === ol)?.quantity, q);
    for (const [ol, codes] of Object.entries((e.excluded ?? {}) as Record<string, string[]>))
      eq(`lines.${lineId}.excluded.${ol}`, [...new Set(line.excluded.find((x) => x.offerLineId === ol)?.reasons.map((r) => r.code) ?? [])], codes);
    if ("unknownTotals" in e) eq(`lines.${lineId}.unknownTotals`, line.options.filter((o) => o.total.state === "unknown").map((o) => o.offerLineId).sort(), e.unknownTotals);
  }
  for (const [id, e] of Object.entries(exp.scenarios ?? {})) {
    const s = result.scenarios.find((x) => x.id === id);
    if (!s) { errors.push(`${c.id} scenario ${id} missing`); continue; }
    if (!e) continue;
    if ("status" in e) eq(`scenarios.${id}.status`, s.status, e.status);
    if ("verification" in e) eq(`scenarios.${id}.verification`, s.verification, e.verification);
    if ("total" in e) eq(`scenarios.${id}.total`, s.totals?.total ?? null, e.total);
    for (const part of ["goods", "delivery", "fees"] as const) if (part in e) eq(`scenarios.${id}.${part}`, s.totals?.[part] ?? null, e[part]);
    if ("allocation" in e) eq(`scenarios.${id}.allocation`, Object.fromEntries(s.allocation.map((a) => [a.requestLineId, offerLineOf(a.optionKey)])), e.allocation);
    if ("alternatives" in e) eq(`scenarios.${id}.alternatives`, s.solver.alternatives.length, e.alternatives);
    if ("optimistic" in e) eq(`scenarios.${id}.optimistic`, s.optimistic?.total ?? null, e.optimistic);
    if ("unboundedOptions" in e) eq(`scenarios.${id}.unboundedOptions`, s.unboundedOptions, e.unboundedOptions);
    if ("conditions" in e) eq(`scenarios.${id}.conditions`, [...new Set(s.conditions.map((m) => m.code))], e.conditions);
  }
  for (const [offerId, e] of Object.entries(exp.suppliers ?? {})) {
    const s = result.suppliers.find((x) => x.offerId === offerId)!;
    if (!e) continue;
    if ("category" in e) eq(`suppliers.${offerId}.category`, s.category, e.category);
    if ("total" in e) eq(`suppliers.${offerId}.total`, s.total.state === "known" ? s.total.value : null, e.total);
    if ("knownTotal" in e) eq(`suppliers.${offerId}.knownTotal`, s.knownTotal, e.knownTotal);
    if ("rank" in e) eq(`suppliers.${offerId}.rank`, s.rank, e.rank);
    if ("missingLines" in e) eq(`suppliers.${offerId}.missingLines`, s.missingLineIds, e.missingLines);
  }
  for (const [baseline, e] of Object.entries(exp.savings ?? {})) {
    const s = result.savings.find((x) => x.baseline === baseline)!;
    if (e === null) { eq(`savings.${baseline}.available`, s.available, false); continue; }
    eq(`savings.${baseline}`, { absolute: s.absolute, percent: s.percent }, e);
  }
  return errors;
}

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
