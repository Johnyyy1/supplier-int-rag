/**
 * Exact purchasing allocation for bounded problems. Pure and deterministic:
 * all money is in integer minor units (BigInt), so no rounding happens here.
 *
 * Model (single award per request line):
 *   choose exactly one option o(i) for every line i
 *   cost   = Σ option cost + Σ over used offers (order fee + delivery fee unless goods ≥ free-delivery threshold)
 *   s.t.   goods of every used offer ≥ its minimum order value
 *          number of distinct suppliers used ≤ maxSuppliers
 *
 * Depth-first branch and bound over lines. The lower bound adds, for every
 * unassigned line, its cheapest option still allowed by the supplier limit,
 * and for every used offer the fixed costs that no threshold can remove. Both
 * are valid because every cost is non-negative and thresholds only remove
 * delivery fees. A completed search is a proof of optimality; a search stopped
 * by the time or node limit is reported as such and never called optimal.
 */

export const SOLVER_VERSION = "bnb@2026-12-13.2";

export interface SolverOption { id: string; offer: string; supplier: string; cost: bigint }
export interface SolverOffer { id: string; orderFee: bigint; deliveryFee: bigint; freeFrom: bigint | null; minimumOrder: bigint }
export interface Problem {
  /** options[i] are the alternatives for line i; a line without options makes the problem infeasible. */
  options: SolverOption[][];
  offers: SolverOffer[];
  maxSuppliers: number | null;
}
export interface SolverConfig { timeLimitMs: number; nodeLimit: number; maxAlternatives: number }
export const DEFAULT_SOLVER: SolverConfig = { timeLimitMs: 2000, nodeLimit: 2_000_000, maxAlternatives: 5 };

export interface Assignment { choice: string[]; cost: bigint; goods: Record<string, bigint>; fixed: Record<string, bigint>; suppliers: string[] }
export type SolverStatus = "optimal" | "feasible" | "infeasible" | "timeout";
export interface SolverResult {
  status: SolverStatus;
  best: Assignment | null;
  /** Other assignments with exactly the optimal cost (at most maxAlternatives), only when the search completed. */
  alternatives: Assignment[];
  nodes: number;
  /** Deterministic statement of what was proven. */
  proof: string;
}

/** Cost and feasibility of a complete choice (one option id per line). Shared by the solver, the oracle and baselines. */
export function evaluate(problem: Problem, choice: SolverOption[]): Assignment | null {
  const goods: Record<string, bigint> = {};
  let cost = 0n;
  for (const option of choice) {
    goods[option.offer] = (goods[option.offer] ?? 0n) + option.cost;
    cost += option.cost;
  }
  const fixed: Record<string, bigint> = {};
  for (const id of Object.keys(goods)) {
    const offer = problem.offers.find((o) => o.id === id);
    if (!offer) throw new Error(`Unknown offer ${id}`);
    if (goods[id] < offer.minimumOrder) return null;
    fixed[id] = offer.orderFee + (offer.freeFrom !== null && goods[id] >= offer.freeFrom ? 0n : offer.deliveryFee);
    cost += fixed[id];
  }
  const suppliers = [...new Set(choice.map((o) => o.supplier))].sort();
  if (problem.maxSuppliers !== null && suppliers.length > problem.maxSuppliers) return null;
  return { choice: choice.map((o) => o.id), cost, goods, fixed, suppliers };
}

/** Deterministic preference among equal-cost assignments: fewer suppliers, then option ids. */
const better = (a: Assignment, b: Assignment) =>
  a.cost !== b.cost ? a.cost < b.cost : a.suppliers.length !== b.suppliers.length ? a.suppliers.length < b.suppliers.length : a.choice.join("|") < b.choice.join("|");

export function solve(problem: Problem, config: SolverConfig = DEFAULT_SOLVER, now: () => number = () => performance.now()): SolverResult {
  const n = problem.options.length;
  if (problem.options.some((o) => !o.length)) return { status: "infeasible", best: null, alternatives: [], nodes: 0, proof: "Některý řádek požadavku nemá žádnou způsobilou nabídku." };
  if (problem.maxSuppliers !== null && problem.maxSuppliers < 1 && n > 0) return { status: "infeasible", best: null, alternatives: [], nodes: 0, proof: "Limit dodavatelů nepovoluje žádného dodavatele." };
  const offers = new Map(problem.offers.map((o) => [o.id, o]));
  // Lines with the fewest options first, options cheapest first (ids break ties): small trees, good incumbents early.
  const order = [...problem.options.keys()].sort((a, b) => problem.options[a].length - problem.options[b].length || a - b);
  const sorted = problem.options.map((options) => [...options].sort((a, b) => (a.cost < b.cost ? -1 : a.cost > b.cost ? 1 : a.id < b.id ? -1 : 1)));
  const minCost = sorted.map((options) => options[0].cost);
  // Cheapest remaining option of each line per supplier, for the bound once the supplier limit is reached.
  const minBySupplier = sorted.map((options) => {
    const m = new Map<string, bigint>();
    for (const o of options) if (!m.has(o.supplier)) m.set(o.supplier, o.cost);
    return m;
  });

  const started = now();
  let nodes = 0;
  let stopped = false;
  let best: Assignment | null = null;
  let ties: Assignment[] = [];
  const chosen: SolverOption[] = new Array(n); // chosen[k] is the option for line order[k]
  const offerUse = new Map<string, number>();
  const supplierUse = new Map<string, number>();
  const inc = (m: Map<string, number>, key: string, d: number) => {
    const v = (m.get(key) ?? 0) + d;
    if (v === 0) m.delete(key);
    else m.set(key, v);
  };

  const bound = (depth: number, partial: bigint) => {
    let lb = partial;
    for (const id of offerUse.keys()) {
      const o = offers.get(id)!;
      lb += o.orderFee + (o.freeFrom === null ? o.deliveryFee : 0n);
    }
    const full = problem.maxSuppliers !== null && supplierUse.size >= problem.maxSuppliers;
    for (let k = depth; k < n; k++) {
      const line = order[k];
      if (!full) { lb += minCost[line]; continue; }
      let m: bigint | null = null;
      for (const s of supplierUse.keys()) {
        const c = minBySupplier[line].get(s);
        if (c !== undefined && (m === null || c < m)) m = c;
      }
      if (m === null) return null; // no supplier still allowed offers this line
      lb += m;
    }
    return lb;
  };

  const visit = (depth: number, partial: bigint) => {
    if (++nodes > config.nodeLimit || (nodes % 1024 === 0 && now() - started > config.timeLimitMs)) stopped = true;
    if (stopped) return;
    const lb = bound(depth, partial);
    if (lb === null || (best && lb > best.cost)) return; // strict: equal-cost allocations are kept as alternatives
    if (depth === n) {
      const byLine: SolverOption[] = new Array(n);
      for (let k = 0; k < n; k++) byLine[order[k]] = chosen[k];
      const result = evaluate(problem, byLine);
      if (!result) return;
      if (!best || result.cost < best.cost) { best = result; ties = [result]; }
      else if (result.cost === best.cost) {
        ties.push(result);
        if (better(result, best)) best = result;
      }
      return;
    }
    const limit = problem.maxSuppliers;
    for (const option of sorted[order[depth]]) {
      if (limit !== null && !supplierUse.has(option.supplier) && supplierUse.size >= limit) continue;
      chosen[depth] = option;
      inc(offerUse, option.offer, 1);
      inc(supplierUse, option.supplier, 1);
      visit(depth + 1, partial + option.cost);
      inc(offerUse, option.offer, -1);
      inc(supplierUse, option.supplier, -1);
      if (stopped) return;
    }
  };
  visit(0, 0n);

  const finalBest = best as Assignment | null;
  if (stopped) {
    return finalBest
      ? { status: "feasible", best: finalBest, alternatives: [], nodes, proof: `Prohledávání zastaveno po ${nodes} uzlech; nalezené řešení není prokázaně optimální.` }
      : { status: "timeout", best: null, alternatives: [], nodes, proof: `Prohledávání zastaveno po ${nodes} uzlech bez přípustného řešení.` };
  }
  if (!finalBest) return { status: "infeasible", best: null, alternatives: [], nodes, proof: `Úplné prohledání metodou větví a mezí (${nodes} uzlů): žádné rozdělení nesplňuje omezení.` };
  const alternatives = ties.filter((t) => t !== finalBest).sort((a, b) => (better(a, b) ? -1 : 1)).slice(0, config.maxAlternatives);
  return {
    status: "optimal", best: finalBest, alternatives, nodes,
    proof: `Úplné prohledání metodou větví a mezí (${nodes} uzlů) s platnou dolní mezí: žádné rozdělení v modelu není levnější.${ties.length > 1 ? ` Stejný optimální náklad má ${ties.length} rozdělení.` : ""}`,
  };
}

/** Correctness oracle for tests: evaluates every combination. Exponential; small problems only. */
export function bruteForce(problem: Problem): { best: Assignment | null; optimalCount: number } {
  let best: Assignment | null = null;
  let count = 0;
  const walk = (i: number, choice: SolverOption[]) => {
    if (i === problem.options.length) {
      const a = evaluate(problem, choice);
      if (!a) return;
      if (!best || a.cost < best.cost) { best = a; count = 1; }
      else if (a.cost === best.cost) { count++; if (better(a, best)) best = a; }
      return;
    }
    for (const option of problem.options[i]) walk(i + 1, [...choice, option]);
  };
  walk(0, []);
  return { best, optimalCount: count };
}
