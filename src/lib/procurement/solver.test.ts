import assert from "node:assert/strict";
import { test } from "node:test";
import { bruteForce, DEFAULT_SOLVER, evaluate, solve, type Problem, type SolverOption } from "./solver.ts";

/** Seeded PRNG (mulberry32) so every property-test case is reproducible from its seed. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomProblem(seed: number): Problem {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const offers = Array.from({ length: int(1, 4) }, (_, i) => ({
    id: `o${i}`,
    orderFee: r() < 0.5 ? 0n : BigInt(int(1, 300)),
    deliveryFee: r() < 0.3 ? 0n : BigInt(int(50, 900)),
    freeFrom: r() < 0.5 ? null : BigInt(int(500, 4000)),
    minimumOrder: r() < 0.6 ? 0n : BigInt(int(100, 3000)),
  }));
  // Two offers may share a supplier (two documents from one supplier).
  const supplierOf = offers.map((_, i) => `s${r() < 0.2 && i > 0 ? i - 1 : i}`);
  const options: SolverOption[][] = Array.from({ length: int(1, 5) }, (_, line) =>
    offers.flatMap((o, i) => (r() < 0.75 ? [{ id: `l${line}-${o.id}`, offer: o.id, supplier: supplierOf[i], cost: BigInt(int(0, 2000)) }] : [])),
  );
  return { options, offers, maxSuppliers: r() < 0.5 ? null : int(1, 3) };
}

test("branch and bound equals exhaustive enumeration on 3000 random problems (cost, feasibility, ties)", () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const problem = randomProblem(seed);
    const exact = bruteForce(problem);
    const result = solve(problem, { ...DEFAULT_SOLVER, maxAlternatives: 1000 });
    if (!exact.best) {
      assert.equal(result.status, "infeasible", `seed ${seed}`);
      continue;
    }
    assert.equal(result.status, "optimal", `seed ${seed}`);
    assert.equal(result.best!.cost, exact.best.cost, `seed ${seed}: cost`);
    assert.deepEqual(result.best!.choice, exact.best.choice, `seed ${seed}: same deterministic tie-break`);
    assert.equal(result.alternatives.length + 1, exact.optimalCount, `seed ${seed}: every equally optimal allocation found`);
    // The reported allocation satisfies every declared constraint.
    const chosen = result.best!.choice.map((id, i) => problem.options[i].find((o) => o.id === id)!);
    assert.ok(chosen.every(Boolean), `seed ${seed}: one option per line`);
    const recomputed = evaluate(problem, chosen)!;
    assert.equal(recomputed.cost, result.best!.cost);
    for (const [offer, goods] of Object.entries(recomputed.goods)) assert.ok(goods >= problem.offers.find((o) => o.id === offer)!.minimumOrder);
    if (problem.maxSuppliers !== null) assert.ok(recomputed.suppliers.length <= problem.maxSuppliers);
  }
});

test("free delivery can make a dearer line the cheaper allocation", () => {
  const problem: Problem = {
    offers: [{ id: "A", orderFee: 0n, deliveryFee: 500n, freeFrom: 1000n, minimumOrder: 0n }, { id: "B", orderFee: 0n, deliveryFee: 0n, freeFrom: null, minimumOrder: 0n }],
    options: [[{ id: "a1", offer: "A", supplier: "A", cost: 600n }], [{ id: "a2", offer: "A", supplier: "A", cost: 450n }, { id: "b2", offer: "B", supplier: "B", cost: 300n }]],
    maxSuppliers: null,
  };
  const result = solve(problem);
  // a1+b2 = 600 + 500 delivery + 300 = 1400; a1+a2 = 1050 ≥ 1000 → free delivery → 1050.
  assert.deepEqual(result.best!.choice, ["a1", "a2"]);
  assert.equal(result.best!.cost, 1050n);
});

test("limits stop the search honestly: never optimal without a completed proof", () => {
  const big: Problem = {
    offers: Array.from({ length: 6 }, (_, i) => ({ id: `o${i}`, orderFee: 10n, deliveryFee: 100n, freeFrom: 5000n, minimumOrder: 0n })),
    options: Array.from({ length: 14 }, (_, l) => Array.from({ length: 6 }, (_, i) => ({ id: `l${l}o${i}`, offer: `o${i}`, supplier: `o${i}`, cost: BigInt(((l * 7 + i * 13) % 17) * 50 + 100) }))),
    maxSuppliers: null,
  };
  const limited = solve(big, { ...DEFAULT_SOLVER, nodeLimit: 50 });
  assert.ok(limited.status === "feasible" || limited.status === "timeout");
  assert.notEqual(limited.status, "optimal");
  assert.equal(limited.alternatives.length, 0);
  let clock = 0;
  const timed = solve(big, { ...DEFAULT_SOLVER, timeLimitMs: 5 }, () => (clock += 10));
  assert.notEqual(timed.status, "optimal");
});

test("infeasible: a line without options, an unmet minimum order value, or too few suppliers", () => {
  assert.equal(solve({ offers: [], options: [[]], maxSuppliers: null }).status, "infeasible");
  const offers = [{ id: "A", orderFee: 0n, deliveryFee: 0n, freeFrom: null, minimumOrder: 5000n }, { id: "B", orderFee: 0n, deliveryFee: 0n, freeFrom: null, minimumOrder: 0n }];
  assert.equal(solve({ offers, options: [[{ id: "a", offer: "A", supplier: "A", cost: 100n }]], maxSuppliers: null }).status, "infeasible");
  const split = [[{ id: "a", offer: "A", supplier: "A", cost: 6000n }], [{ id: "b", offer: "B", supplier: "B", cost: 1n }]];
  assert.equal(solve({ offers, options: split, maxSuppliers: 1 }).status, "infeasible");
  assert.equal(solve({ offers, options: split, maxSuppliers: 2 }).status, "optimal");
});
