import assert from "node:assert/strict";
import test from "node:test";
import { div, mul, numberToDecimal, parseNumber, within } from "./numbers.ts";
import { parseCurrency, parseDate, parseDeliveryDays, parseUnitAmount, parseVatBasis, parseVatRate } from "./units.ts";

const value = (text: string) => {
  const result = parseNumber(text);
  return result.ok ? result.value : result.reason;
};

test("parses Czech and international number formats", () => {
  assert.equal(value("1 234,50 Kč"), "1234.50");
  assert.equal(value("1 234,50"), "1234.50");
  assert.equal(value("1.234,50"), "1234.50");
  assert.equal(value("1,234.50"), "1234.50");
  assert.equal(value("12,5"), "12.5");
  assert.equal(value("0,125"), "0.125");
  assert.equal(value("1234.567"), "1234.567");
  assert.equal(value("1 850,-"), "1850");
  assert.equal(value("−3,5"), "-3.5");
  assert.equal(value("1 000 000"), "1000000");
  assert.equal(value("1 850,00 100 m"), "1850.00", "stops at the first number");
});

test("reports ambiguous and missing numbers instead of guessing", () => {
  assert.equal(value("1.234"), "ambiguous");
  assert.equal(value("12,500"), "ambiguous");
  assert.equal(value("na dotaz"), "unparseable");
  assert.equal(value(""), "unparseable");
});

test("decimal arithmetic is exact", () => {
  assert.equal(mul("0.1", "3"), "0.3");
  assert.equal(mul("12.40", "250"), "3100.00");
  assert.equal(div("1850.00", "100"), "18.5");
  assert.equal(div("10", "3", 4), "3.3333");
  assert.equal(div("2", "3", 2), "0.67");
  assert.ok(within("3100.00", "3100.004", "0.01"));
  assert.ok(!within("3100.00", "3101", "0.01"));
  assert.equal(numberToDecimal(0.1 + 0.2), "0.30000000000000004");
  assert.equal(numberToDecimal(1e-7), "0.0000001");
});

test("recognizes units and price bases without guessing unknown ones", () => {
  assert.deepEqual(parseUnitAmount("Kč/100 m"), { quantity: "100", unit: "m", raw: "Kč/100 m" });
  assert.deepEqual(parseUnitAmount("ks"), { quantity: null, unit: "ks", raw: "ks" });
  assert.deepEqual(parseUnitAmount("bm"), { quantity: null, unit: "m", raw: "bm" });
  assert.equal(parseUnitAmount("1 km").quantity, "1000");
  assert.deepEqual(parseUnitAmount("role"), { quantity: null, unit: null, raw: "role" });
  assert.equal(parseUnitAmount("bal. 10 ks").unit, "bal");
});

test("parses currency, VAT, dates and delivery times", () => {
  assert.equal(parseCurrency("Kč"), "CZK");
  assert.equal(parseCurrency("Ceny v EUR"), "EUR");
  assert.equal(parseCurrency("koruny"), "CZK");
  assert.equal(parseCurrency("Kurz"), null);
  assert.equal(parseVatBasis("Ceny jsou uvedeny bez DPH"), "excl");
  assert.equal(parseVatBasis("vč. DPH"), "incl");
  assert.equal(parseVatRate("DPH 21 %"), "21");
  assert.equal(parseDate("Platnost do 30. 11. 2026"), "2026-11-30");
  assert.equal(parseDate("2026-02-30"), null);
  assert.equal(parseDeliveryDays("3 pracovní dny"), 3);
  assert.equal(parseDeliveryDays("2 týdny"), 14);
  assert.equal(parseDeliveryDays("skladem"), null);
});
