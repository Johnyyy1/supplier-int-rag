import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { benchmarkPlan, priceProblem, reserveBudget, settleBudget, turnFits } from "./benchmark-budget.ts";

test("the plan bounds requests and worst-case cost; turns stop before crossing the budget", () => {
  const plan = benchmarkPlan({ cases: 26, turns: 28, maxSteps: 6, maxAttempts: 2, perTurnCeilingUsd: "0.50", budgetUsd: "10" });
  assert.equal(plan.maxRequests, 336);
  assert.equal(Number(plan.worstCaseUsd), 14);
  assert.equal(turnFits("9.50", "0.50", "10"), true);
  assert.equal(turnFits("9.51", "0.50", "10"), false);
});

test("paid runs need a sourced price verified within 30 days", () => {
  const price = { input: "1", output: "2", source: "provider pricing page" };
  assert.match(priceProblem(undefined, "2026-12-16")!, /no price/);
  assert.match(priceProblem(price, "2026-12-16")!, /verifiedAt/);
  assert.match(priceProblem({ ...price, verifiedAt: "2026-10-01" }, "2026-12-16")!, /older/);
  assert.match(priceProblem({ ...price, source: " ", verifiedAt: "2026-12-15" }, "2026-12-16")!, /source/);
  assert.equal(priceProblem({ ...price, verifiedAt: "2026-12-15" }, "2026-12-16"), null);
});

test("the ledger reserves whole budgets and refuses runs beyond the aggregate", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "si-ledger-"));
  const file = path.join(dir, "ledger.json");
  try {
    reserveBudget(file, "openai", "15", "45");
    reserveBudget(file, "anthropic", "15", "45");
    assert.throws(() => reserveBudget(file, "gemini", "15.01", "45"), /does not fit/);
    settleBudget(file, "openai", "3.2");
    reserveBudget(file, "gemini", "15", "45"); // 3.2 + 15 + 15 = 33.2
    assert.throws(() => reserveBudget(file, "extra", "12", "45"), /11\.8 left/);
    assert.throws(() => reserveBudget(file, "x", "1", "100"), /aggregate budget is 45/);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).runs.length, 3);
    // A concurrent run holding the lock: refused, ledger unchanged, lock left to its owner.
    writeFileSync(`${file}.lock`, "");
    assert.throws(() => reserveBudget(file, "racer", "1", "45"), /locked by another run/);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).runs.length, 3);
    rmSync(`${file}.lock`);
    reserveBudget(file, "after", "1", "45");
    assert.ok(!existsSync(`${file}.lock`), "the lock is released after a reservation");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
