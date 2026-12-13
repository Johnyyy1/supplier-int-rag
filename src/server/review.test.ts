import assert from "node:assert/strict";
import test from "node:test";
import { validateCorrection } from "./review.ts";

test("reviewer numbers accept a decimal comma and spaced thousands, never an ambiguous mix", () => {
  assert.equal(validateCorrection("unitPrice", "89,00"), "89.00");
  assert.equal(validateCorrection("unitPrice", "1 090,50"), "1090.50");
  assert.equal(validateCorrection("unitPrice", "12.5"), "12.5");
  assert.equal(validateCorrection("unitPrice", null), null);
  assert.throws(() => validateCorrection("unitPrice", "1.090,50"), { status: 400 });
  assert.throws(() => validateCorrection("priceBasisQuantity", "0"), { status: 400 });
  assert.equal(validateCorrection("description", "Zásuvka 1,5 m"), "Zásuvka 1,5 m", "text fields are untouched");
  assert.throws(() => validateCorrection("unit", "kus"), { status: 400 });
});
