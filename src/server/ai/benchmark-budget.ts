import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { add, compare, mul, sub } from "../pipeline/numbers.ts";
import type { Price } from "./pricing.ts";

/**
 * Spend controls for paid model benchmarks (docs/provider-evaluation.md). A run
 * reserves its whole budget in a ledger before the first call, so the sum of
 * all runs can never exceed the aggregate limit, and stops before any turn
 * whose worst case would cross its own budget.
 */

export interface BenchmarkPlan {
  cases: number; turns: number; maxStepsPerTurn: number; maxAttemptsPerCall: number;
  maxRequests: number; perTurnCeilingUsd: string; worstCaseUsd: string; budgetUsd: string;
}

export function benchmarkPlan(input: { cases: number; turns: number; maxSteps: number; maxAttempts: number; perTurnCeilingUsd: string; budgetUsd: string }): BenchmarkPlan {
  return {
    cases: input.cases, turns: input.turns, maxStepsPerTurn: input.maxSteps, maxAttemptsPerCall: input.maxAttempts,
    maxRequests: input.turns * input.maxSteps * input.maxAttempts,
    perTurnCeilingUsd: input.perTurnCeilingUsd, worstCaseUsd: mul(String(input.turns), input.perTurnCeilingUsd), budgetUsd: input.budgetUsd,
  };
}

/** Whether one more turn fits: what was spent plus that turn's ceiling stays within the budget. */
export const turnFits = (spentUsd: string, perTurnCeilingUsd: string, budgetUsd: string) => compare(add(spentUsd, perTurnCeilingUsd), budgetUsd) <= 0;

/** A price may drive a paid run only if it names its source and was checked recently against the provider's page. */
export function priceProblem(price: Price | undefined, today: string, maxAgeDays = 30): string | null {
  if (!price) return "no price configured";
  if (!price.source?.trim()) return "price has no source";
  if (!price.verifiedAt || !/^\d{4}-\d{2}-\d{2}$/.test(price.verifiedAt)) return "price has no verifiedAt date (YYYY-MM-DD)";
  const age = (Date.parse(today) - Date.parse(price.verifiedAt)) / 86_400_000;
  if (age < 0 || age > maxAgeDays) return `price verifiedAt ${price.verifiedAt} is older than ${maxAgeDays} days`;
  return null;
}

interface Ledger { aggregateBudgetUsd: string; runs: { label: string; reservedUsd: string; spentUsd: string | null; at: string }[] }

const read = (file: string, aggregateBudgetUsd: string): Ledger => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { aggregateBudgetUsd, runs: [] });

/** Runs `fn` holding an exclusive lock on the ledger, so two runs starting together cannot both take the last budget. */
function locked<T>(file: string, fn: () => T): T {
  let fd: number;
  try {
    fd = openSync(`${file}.lock`, "wx");
  } catch {
    throw new Error(`ledger ${file} is locked by another run; if none is starting, remove ${file}.lock`);
  }
  try {
    return fn();
  } finally {
    closeSync(fd);
    unlinkSync(`${file}.lock`);
  }
}

/** Reserves a run's full budget; refuses if all reservations together would exceed the aggregate budget. */
export function reserveBudget(file: string, label: string, budgetUsd: string, aggregateBudgetUsd: string) {
  locked(file, () => reserve(file, label, budgetUsd, aggregateBudgetUsd));
}

function reserve(file: string, label: string, budgetUsd: string, aggregateBudgetUsd: string) {
  const ledger = read(file, aggregateBudgetUsd);
  if (compare(ledger.aggregateBudgetUsd, aggregateBudgetUsd) !== 0) throw new Error(`ledger aggregate budget is ${ledger.aggregateBudgetUsd} USD, not ${aggregateBudgetUsd}`);
  // A settled run counts with what it spent, an unsettled one (crashed, running) with its whole reservation.
  const committed = ledger.runs.reduce((n, r) => add(n, r.spentUsd ?? r.reservedUsd), "0");
  if (compare(add(committed, budgetUsd), aggregateBudgetUsd) > 0)
    throw new Error(`budget ${budgetUsd} USD does not fit: ${committed} of ${aggregateBudgetUsd} USD already committed, ${sub(aggregateBudgetUsd, committed)} left`);
  ledger.runs.push({ label, reservedUsd: budgetUsd, spentUsd: null, at: new Date().toISOString() });
  writeFileSync(file, JSON.stringify(ledger, null, 1));
}

/** Records what a reserved run actually spent (provider estimates; invoices are authoritative). */
export function settleBudget(file: string, label: string, spentUsd: string) {
  locked(file, () => settle(file, label, spentUsd));
}

function settle(file: string, label: string, spentUsd: string) {
  const ledger = read(file, "0");
  const run = ledger.runs.findLast((r) => r.label === label && r.spentUsd === null);
  if (!run) throw new Error(`no open reservation ${label}`);
  run.spentUsd = spentUsd;
  writeFileSync(file, JSON.stringify(ledger, null, 1));
}
