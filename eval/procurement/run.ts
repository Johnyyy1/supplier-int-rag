// Procurement engine evaluation on the SYNTHETIC hand-computed dataset
// (eval/procurement/scenarios.json). This measures exact correctness against
// independently computed expectations; it is not an empirical measurement on
// real supplier data (see docs/procurement-evaluation-protocol.md for that).
// Usage: node eval/procurement/run.ts [--out eval/results/<file>.json]
import { readFileSync, writeFileSync } from "node:fs";
import { caseInput, check, type Case } from "../../src/lib/procurement/dataset.ts";
import { CALCULATION_POLICY, compareOffers } from "../../src/lib/procurement/engine.ts";
import { SOLVER_VERSION } from "../../src/lib/procurement/solver.ts";

const dataset = JSON.parse(readFileSync(new URL("./scenarios.json", import.meta.url), "utf8")) as { cases: Case[] };
const countChecks = (expected: unknown): number =>
  expected && typeof expected === "object" && !Array.isArray(expected) ? Object.values(expected).reduce<number>((n, v) => n + (v && typeof v === "object" && !Array.isArray(v) ? countChecks(v) : 1), 0) : 1;

const cases = dataset.cases.map((c) => {
  const input = caseInput(c);
  const started = performance.now();
  const result = compareOffers(input);
  const ms = performance.now() - started;
  const errors = check(c, result);
  // Second run on the same input must be identical (determinism).
  const deterministic = JSON.stringify(compareOffers(input)) === JSON.stringify(result);
  return { id: c.id, title: c.title, covers: c.covers, checks: countChecks(c.expected), errors, deterministic, ms: Math.round(ms * 100) / 100, statuses: Object.fromEntries(result.scenarios.map((s) => [s.id, `${s.status}${s.verification ? `/${s.verification}` : ""}`])) };
});

const covered = [...new Set(dataset.cases.flatMap((c) => c.covers))].sort();
const summary = {
  kind: "synthetic",
  note: "Hand-computed expectations, synthetic offers. Not an empirical result on real supplier documents.",
  policy: CALCULATION_POLICY, solver: SOLVER_VERSION, date: new Date().toISOString().slice(0, 10),
  cases: cases.length, casesPassed: cases.filter((c) => !c.errors.length).length,
  checks: cases.reduce((n, c) => n + c.checks, 0), checksFailed: cases.reduce((n, c) => n + c.errors.length, 0),
  deterministic: cases.every((c) => c.deterministic),
  maxCaseMs: Math.max(...cases.map((c) => c.ms)),
  covered,
};
console.log(JSON.stringify(summary, null, 2));
for (const c of cases) if (c.errors.length) console.log(c.id, c.errors);
const out = process.argv.indexOf("--out");
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ summary, cases }, null, 2) + "\n");
process.exitCode = summary.checksFailed || !summary.deterministic ? 1 : 0;
