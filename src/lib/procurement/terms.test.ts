import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmedValue, known, unknown, type Term } from "./terms.ts";

test("unknown and inferred terms never yield a usable value", () => {
  const cell = { kind: "cell", documentVersionId: "v", cellId: "r1c4", text: "89,00" } as const;
  assert.equal(confirmedValue(known("89.00", cell)), "89.00");
  assert.equal(confirmedValue(known("excl", cell, true)), null); // VAT basis guessed by the pipeline
  const price: Term<string> = unknown();
  assert.equal(confirmedValue(price), null);
  assert.deepEqual(price, { state: "unknown", reason: "not_stated" });
});
