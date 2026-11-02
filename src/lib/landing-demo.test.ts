import assert from "node:assert/strict";
import { test } from "node:test";
import { materialProject } from "./demo/fixtures/project-material.ts";
import { costScenarios, reviewScenarios } from "./landing-demo.ts";

const SUPPLIERS = ["severka", "voltana", "kabelmont"];

test("cost demo: the lowest unit price is not the lowest purchase until the MOQ is met", () => {
  const [small, atMoq] = costScenarios(materialProject, "cyky-5x25", [200, 500], SUPPLIERS);
  const pick = (offers: typeof small.offers, key: "isLowestUnit" | "isLowestTotal") =>
    offers.find((offer) => offer[key])?.supplier;

  assert.equal(pick(small.offers, "isLowestUnit"), "Kabelmont");
  assert.equal(pick(small.offers, "isLowestTotal"), "Voltana");
  assert.equal(small.offers.find((offer) => offer.supplier === "Kabelmont")?.orderQuantity, 500);
  assert.equal(small.offers.find((offer) => offer.supplier === "Voltana")?.lineTotal, 9440);

  assert.equal(pick(atMoq.offers, "isLowestUnit"), "Kabelmont");
  assert.equal(pick(atMoq.offers, "isLowestTotal"), "Kabelmont");
});

test("review demo: a pending match never wins until a person confirms it", () => {
  const { pending, confirmed, rejected } = reviewScenarios(
    materialProject,
    "jistic-b16",
    "o-voltana-1-jistic-b16",
    SUPPLIERS,
  );
  const best = (scenario: typeof pending) => scenario.offers.find((offer) => offer.isBest)?.supplier;

  assert.equal(pending.status, "needs_review");
  assert.equal(best(pending), "Severka");
  assert.equal(best(confirmed), "Voltana");
  assert.equal(best(rejected), "Severka");
  // Kabelmont's "na dotaz" stays unknown in every scenario: never a zero.
  for (const scenario of [pending, confirmed, rejected]) {
    assert.equal(scenario.offers.find((offer) => offer.supplier === "Kabelmont")?.unitPrice, null);
  }
});
