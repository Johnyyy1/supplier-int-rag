// Below-hero sections against a running server: E2E_BASE=http://localhost:3123 node e2e/landing.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ locale: "cs-CZ", viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

// Intl output uses non-breaking spaces: compare text as a reader sees it.
const read = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
const activeStep = () => page.locator(".si-l-steps button[aria-current]").innerText();
const stepped = (name) => page.waitForFunction((n) => document.querySelector(".si-l-steps button[aria-current]")?.textContent.includes(n), name);
const panelLabel = () => page.locator('.si-l-frameTabs [data-active]').innerText();
const instant = () => page.addStyleTag({ content: "html:has(.si-hero-navbar) { scroll-behavior: auto !important; }" });

try {
  await page.goto(base, { waitUntil: "networkidle" });
  await instant();

  // Native scroll drives the steps, in both directions, with the stage pinned.
  const runway = await page.locator(".si-l-runway").evaluate((el) => ({ top: el.getBoundingClientRect().top + scrollY, height: el.offsetHeight }));
  const range = runway.height - 900;
  for (const [index, name, tab] of [[0, "Nahrát", "Dokumenty"], [1, "Vytěžit", "Položky"], [2, "Spárovat", "Párování produktů"], [3, "Porovnat", "Porovnání"], [1, "Vytěžit", "Položky"]]) {
    await page.evaluate((y) => scrollTo(0, y), runway.top + ((index + 0.5) / 4) * range);
    await stepped(name);
    await page.waitForTimeout(200);
    assert.equal(await panelLabel(), tab);
    assert.equal(Math.round(await page.locator(".si-l-pin").evaluate((el) => el.getBoundingClientRect().top)), 0, "stage stays pinned");
    assert.equal(await page.locator(".si-l-panel[data-active]").count(), 1);
    assert.equal(await page.locator(".si-l-panel:not([data-active])").first().evaluate((el) => getComputedStyle(el).visibility), "hidden");
  }
  console.log("PASS scroll drives steps forwards and backwards, stage pinned");

  // Keyboard: activating a step scrolls to it and keeps it active.
  await page.locator(".si-l-steps button").nth(3).focus();
  await page.keyboard.press("Enter");
  await stepped("Porovnat");
  await page.waitForTimeout(100);
  assert.equal((await activeStep()).includes("Porovnat"), true);
  assert.equal(await page.getByRole("status").filter({ hasText: "Krok 4 ze 4" }).count(), 1);
  console.log("PASS keyboard step navigation announces the step");

  // The nav's section anchor lands with the stage in place.
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('.si-hero-navPill [href="#jak-to-funguje"]').click();
  await page.waitForFunction(() => Math.abs(document.querySelector("#jak-to-funguje").getBoundingClientRect().top) < 2);
  console.log("PASS nav anchor lands on the pinned stage");

  // Evidence panel follows the selected price, and an unknown stays unknown.
  const panel = page.locator(".si-l-evPanel");
  const proofTop = page.locator("#dukazy");
  await proofTop.scrollIntoViewIfNeeded();
  assert.match(await read(panel), /Voltana_nabidka_NA-2026-1184\.pdf.*29,00 Kč\/m/);
  await page.getByRole("button", { name: /^Severka: 29,80/ }).click();
  await panel.locator(".si-l-evWhere", { hasText: "List Ceník, buňka E13" }).waitFor();
  assert.match(await read(panel), /2 980,00 Kč ÷ 100 m = 29,80 Kč\/m/);
  await page.getByRole("button", { name: /^Kabelmont: Bez ceny/ }).click();
  const unknown = await read(panel);
  assert.match(unknown, /na dotaz/);
  assert.match(unknown, /Cena není v nabídce uvedena/);
  assert.doesNotMatch(unknown, /0,00 Kč/);
  await page.getByRole("button", { name: /^Voltana: Nelze srovnat/ }).click();
  assert.match(await read(panel), /Nabídka neuvádí převod z jednotky „kg“ na m/);
  const ringAligned = await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 320));
    const ring = document.querySelector(".si-l-evRing").getBoundingClientRect();
    const cell = document.querySelector('.si-l-evTable [aria-pressed="true"]').getBoundingClientRect();
    return Math.abs(ring.left - cell.left) < 1 && Math.abs(ring.top - cell.top) < 1;
  });
  assert.ok(ringAligned, "selection ring lands on the selected cell");
  console.log("PASS evidence panel updates, unknown values never read as numbers");

  // Cost: the engine's result flips once the MOQ is met.
  const cost = page.locator(".si-l-cost");
  assert.match(await cost.locator('[data-best]').innerText(), /Voltana/);
  await cost.getByRole("radio", { name: "500 m" }).check({ force: true });
  assert.match(await read(cost.locator("[data-best]")), /Kabelmont.*23 050 Kč/);
  console.log("PASS cost explorer recalculates at the MOQ");

  // Review: a pending match wins only after a person confirms it, and focus survives.
  const review = page.locator(".si-l-review");
  assert.match(await read(review.locator("[data-best]")), /84,50/);
  await review.getByRole("button", { name: "Potvrdit shodu" }).focus();
  await page.keyboard.press("Enter");
  await review.getByRole("button", { name: "Vrátit" }).waitFor();
  assert.match(await read(review.locator("[data-best]")), /78,90/);
  await page.waitForFunction(() => document.activeElement?.textContent === "Vrátit");
  await page.keyboard.press("Enter");
  await review.getByRole("button", { name: "Zamítnout" }).click();
  assert.match(await read(review), /Shoda zamítnuta/);
  assert.match(await read(review.locator("[data-best]")), /84,50/);
  console.log("PASS review demo: decision changes the result, focus preserved");

  // Every width: no overflow, one h1, no panel losing content, stepper works.
  for (const [width, height] of [[1440, 900], [1024, 768], [1024, 760], [1440, 760], [1024, 700], [768, 1024], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.goto(base, { waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `overflow at ${width}`);
    assert.equal(await page.locator("h1").count(), 1);
    const pinned = await page.evaluate(() => matchMedia("(min-width: 1024px) and (min-height: 760px)").matches);
    for (let index = 0; index < 4; index++) {
      await page.locator(".si-l-steps button").nth(index).click();
      await page.waitForTimeout(pinned ? 700 : 80);
      const clipped = await page.locator(".si-l-panel[data-active]").evaluate((el) => el.scrollHeight - el.clientHeight);
      assert.ok(clipped <= 0, `step ${index + 1} clips ${clipped}px at ${width}x${height}`);
    }
    const small = await page.evaluate(() => [...document.querySelectorAll(".si-l-steps button")].every((el) => el.getBoundingClientRect().height >= 44));
    assert.ok(small, `step targets at ${width}`);
    console.log(`PASS ${width}x${height}: no overflow, panels fit, step targets ok`);
  }

  // Reduced motion: nothing hidden or moving, the reveal is not armed.
  const reduced = await browser.newPage({ locale: "cs-CZ", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await reduced.goto(base, { waitUntil: "networkidle" });
  assert.equal(await reduced.locator(".si-l-stage").getAttribute("data-reveal"), null);
  assert.equal(await reduced.locator(".si-l-panel").first().evaluate((el) => getComputedStyle(el).transform), "none");
  await reduced.close();
  console.log("PASS reduced motion");

  assert.deepEqual(errors, []);
  console.log("PASS no console or page errors");
} finally {
  await browser.close();
}
