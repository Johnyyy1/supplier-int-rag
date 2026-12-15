import assert from "node:assert/strict";
import { test } from "node:test";
import { understandQuery } from "./query.ts";
import { buildContext } from "./context.ts";
import type { Passage } from "./documents.ts";

test("bilingual deterministic routing does not replace business literals", () => {
  const question = "Which supplier is cheapest for 500 units?";
  assert.deepEqual(understandQuery(question).steps, ["calculateScenarios"]);
  assert.equal(understandQuery(question).question, question);
  assert.deepEqual(understandQuery(question).literals, ["500 units"]);
  assert.deepEqual(understandQuery("Kdo je nejlevnější pro 500 ks včetně dopravy?").steps,
    ["calculateScenarios", "retrieveCommercialEvidence"]);
  assert.equal(understandQuery("Find all offers for manufacturer part 069731.").exactCode, "069731");
  assert.equal(understandQuery("Číslo dílu 69731.").exactCode, "69731");
  assert.deepEqual(understandQuery("Is shipping free for manufacturer part 069731?").steps,
    ["lookupProduct", "retrieveCommercialEvidence"]);
  assert.equal(understandQuery("kontakt na dodavatele").category, "supplier");
  assert.equal(understandQuery("Compare the previous offer").category, "historical");
  assert.equal(understandQuery("Compare offers across suppliers").category, "synthesis");
  assert.equal(understandQuery("Under which conditions does supplier A offer free delivery?").category, "commercial");
  assert.deepEqual(understandQuery("Sleva 7,5 % od 0500 EUR").literals, ["7,5 %", "0500 EUR"]);
  assert.throws(() => understandQuery("a".repeat(2001)));
  assert.throws(() => understandQuery("a\0b"));
});

test("context keeps paragraph and exception atomic, retains version identities and exposes omissions", () => {
  const passage: Passage = {
    id: "00000000-0000-4000-8000-000000000001", documentId: "d", documentVersionId: "v",
    runId: "run", kind: "text", section: "p1", heading: "Delivery", ordinal: 1, termTypes: [],
    supplierId: "s", refs: [{ rowId: "r1", locator: "p1", cellIds: ["c1"] }],
    text: "Delivery is free above 500 EUR.", contentHash: "first",
  };
  const exception = { ...passage, id: "00000000-0000-4000-8000-000000000002", ordinal: 2,
    text: "Except for oversized shipments.", contentHash: "second" };
  const other = { ...passage, id: "00000000-0000-4000-8000-000000000003", runId: "other", documentVersionId: "v2" };
  const e = { passages: [passage, exception, passage, other], approved: [], unreviewed: [], conflicts: [],
    missing: [], termLimitReached: false };
  const full = buildContext(e, { contextLimit: 16000, reservedTokens: 2000, evidenceTokens: 5000 });
  assert.equal(full.entries.length, 2);
  assert.equal(full.entries[0].sources.length, 2);
  assert.equal(full.metrics.duplicates, 1);
  assert.equal(full.metrics.chunkCoverage, 1);
  const clipped = buildContext(e, { contextLimit: 400, reservedTokens: 75, evidenceTokens: 5000 });
  assert.equal(clipped.insufficientEvidence, true);
  assert.equal(clipped.entries.some((entry) => entry.sources.some((source) => source.id === passage.id)), false);
  assert.deepEqual(clipped.metrics.truncationReasons, ["section_exceeds_budget"]);
});
