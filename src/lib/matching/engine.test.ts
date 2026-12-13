import assert from "node:assert/strict";
import { test } from "node:test";
import { CATEGORY_POLICIES, classifyAgainstMembers, classifyPair, gtinKey, identityKey, manufacturerKey, mpnKey, normalize, normalizeProduct, validGtin, type ProductInput } from "./engine.ts";

const all = { description: true, manufacturer: true, mpn: true, ean: true };
const p = (description: string, extra: Partial<ProductInput> = {}, trusted = all) => normalizeProduct({ supplierId: "s", description, trusted, ...extra });

test("normalization keeps electrical distinctions, identifier zeros and folds formatting", () => {
  assert.equal(normalize(" CYKY-J 3 × 2,5 "), "cyky-j 3x2.5");
  assert.notEqual(normalize("CYKY-J"), normalize("CYKY-O"));
  assert.equal(manufacturerKey("OEZ s.r.o."), manufacturerKey("oez"));
  assert.equal(mpnKey("LTN-16B-1"), mpnKey("ltn16b1"));
  assert.equal(mpnKey("00123"), "00123");
  assert.equal(validGtin("4006381333931"), true);
  assert.equal(validGtin("4006381333932"), false);
  assert.equal(gtinKey("4006381333931"), "04006381333931");
});

test("identity requires trusted identifiers and complete parameters; conflicts reject", () => {
  const a = p("Jistič B16/1, 6 kA", { manufacturer: "OEZ", mpn: "0016" });
  assert.equal(classifyPair(a, p("Jistič 16 A 1P char. B", { manufacturer: "OEZ", mpn: "0016" })).verdict, "needs_review"); // capacity unknown
  assert.equal(classifyPair(a, p("Jistič B16/1 10 kA", { manufacturer: "OEZ", mpn: "0016" })).verdict, "incompatible");
  assert.equal(classifyPair(a, p("Jistič B16/1 6 kA", { manufacturer: "OEZ", mpn: "0016" }, { description: true, manufacturer: true, mpn: false, ean: true })).verdict, "needs_review");
  assert.equal(classifyPair(a, p("Circuit breaker B16 1P 6kA", { manufacturer: "OEZ s.r.o.", mpn: "00-16" })).verdict, "verified");
  assert.equal(classifyPair(a, p("Jistič B16/1 6 kA", { manufacturer: "Schneider", mpn: "0016" })).verdict, "incompatible");
});

test("similar names with different dimensions, material or colour are not interchangeable", () => {
  const gtin = { ean: "4006381333931" };
  assert.equal(classifyPair(p("Hmoždinka 8x40 nylon", gtin), p("Hmoždinka 8x50 nylon", gtin)).verdict, "incompatible");
  assert.equal(classifyPair(p("Šroub 6x30 nerez A2", gtin), p("Šroub 6x30 pozink", gtin)).verdict, "incompatible");
  assert.equal(classifyPair(p("Zásuvka Tango bílá", gtin), p("Zásuvka Tango černá", gtin)).verdict, "incompatible");
  assert.equal(classifyPair(p("CYKY-J 3x2,5"), p("CYKY-J 3x1,5")).verdict, "incompatible");
  // Units and spellings that state the same value are not conflicts.
  assert.equal(normalizeProduct({ supplierId: "s", description: "Panel LED 60x60 cm", trusted: {} }).attributes.dimensions?.value, "600x600");
  assert.equal(normalizeProduct({ supplierId: "s", description: "Jistič B16 1-pole", trusted: {} }).attributes.poles?.value, "1");
});

test("different packaging of the same product needs review, never automatic approval", () => {
  const id = { manufacturer: "PRAKAB", mpn: "00125" };
  const result = classifyPair(p("CYKY-J 3x2,5 100 m", id), p("CYKY J 3×2.5 50 m", id));
  assert.equal(result.verdict, "needs_review");
  assert.match(result.explanation, /balení/);
  assert.equal(classifyPair(p("CYKY-J 3x2,5 100 m", id), p("Kabel CYKY-J 3x2.5 100m", id)).verdict, "verified");
});

test("lexical similarity alone never verifies, and complete linkage checks every member", () => {
  assert.equal(classifyPair(p("CYKY-J 3x2,5"), p("CYKY-J 3x2,5")).verdict, "needs_review");
  const id = { manufacturer: "PRAKAB", mpn: "00125" };
  const q = p("CYKY-J 3x2,5", id);
  assert.equal(classifyAgainstMembers(q, [p("CYKY-J 3x2.5", id), p("CYKY-J 3x4", id)]).verdict, "incompatible");
  assert.equal(classifyAgainstMembers(q, [p("CYKY-J 3x2.5", id), p("CYKY-J 3x2.5 hliník", id)]).verdict, "needs_review");
  assert.throws(() => classifyAgainstMembers(q, []));
});

test("identity key ignores packaging and prices but tracks identity fields", () => {
  const base = { supplierId: "s", description: "CYKY-J 3x2,5", trusted: {} };
  assert.equal(identityKey({ ...base, packaging: "100 m" }), identityKey(base));
  assert.notEqual(identityKey({ ...base, mpn: "1" }), identityKey(base));
  assert.notEqual(identityKey({ ...base, supplierId: "t" }), identityKey(base));
});

test("part numbers differing only by leading zeros go to a person: not equal, not a conflict", () => {
  const a = p("Zásuvka Plexo šedá IP55", { manufacturer: "Legrand", mpn: "069731" });
  const b = p("Legrand Plexo socket grey IP55", { manufacturer: "LEGRAND", mpn: "69731" });
  const result = classifyPair(a, b);
  assert.equal(result.verdict, "needs_review", "a human may confirm it (an incompatible verdict could never be confirmed)");
  assert.match(result.explanation, /úvodními nulami/);
  assert.notDeepEqual(a.keys, b.keys, "leading zeros stay significant in identity keys: no automatic link");
  // A real difference is still a conflict.
  assert.equal(classifyPair(a, p("Legrand Plexo socket grey IP55", { manufacturer: "LEGRAND", mpn: "069732" })).verdict, "incompatible");
});

test("category rules are data: every policy declares its required attributes and extracts them", () => {
  const byCategory = Object.fromEntries(CATEGORY_POLICIES.map((policy) => [policy.category, policy]));
  assert.deepEqual(byCategory.cable.required, ["type", "conductors", "section"]);
  assert.deepEqual(byCategory.breaker.required, ["current", "poles", "curve", "capacity"]);
  for (const [description, category] of [["Kabel CYKY-J 3x2,5", "cable"], ["Jistič B16/1 10kA", "breaker"], ["Krabice KU 68", "other"]] as const) {
    const product = normalizeProduct({ supplierId: "s", description, trusted: {} });
    assert.equal(product.category, category);
    for (const attribute of byCategory[category]?.required ?? []) assert.ok(product.attributes[attribute], `${description}: ${attribute}`);
  }
});

test("a shortened manufacturer name is uncertain, a different one is a conflict", () => {
  const id = { mpn: "A9F04110", ean: "3308970001100" };
  const long = p("Jistič iC60N C10 1P", { ...id, manufacturer: "Schneider Electric" });
  assert.equal(classifyPair(long, p("Schneider circuit breaker iC60N 1P C 10A", { ...id, manufacturer: "Schneider" })).verdict, "needs_review");
  assert.equal(classifyPair(long, p("Jistič iC60N C10 1P", { ...id, manufacturer: "Hager" })).verdict, "incompatible");
});
