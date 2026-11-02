// Below-hero sections against a running server: E2E_BASE=http://localhost:3123 node e2e/landing.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ locale: "cs-CZ", viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

try {
  await page.goto(base, { waitUntil: "networkidle" });

  // Every link resolves: anchors to an element on this page, routes to a 200.
  const hrefs = await page.locator("a[href]").evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute("href")))]);
  for (const href of hrefs) {
    if (href.startsWith("#")) assert.equal(await page.locator(href).count(), 1, `anchor ${href}`);
    else assert.equal((await page.request.get(new URL(href, base).href)).status(), 200, `route ${href}`);
  }
  console.log(`PASS ${hrefs.length} links resolve: ${hrefs.join(" ")}`);

  await page.locator(".si-l-cta").getByRole("link", { name: "Vyzkoušet demo" }).click();
  await page.waitForURL("**/dashboard");
  console.log("PASS closing CTA opens the demo");

  await page.goto(base, { waitUntil: "networkidle" });
  const panel = (name) => page.getByRole("tabpanel", { name });
  const focusRing = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);

  // Process rail: a click and the arrow keys both move the step, and the page never shifts.
  const heightBefore = await page.locator(".si-l-how").evaluate((el) => el.offsetHeight);
  await page.getByRole("tab", { name: "Spárovat" }).click();
  await panel("Spárovat").getByRole("heading", { name: "Ověříte shody produktů" }).waitFor();
  assert.equal(await focusRing(), "none", "no focus ring after a mouse click");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("tab", { name: "Porovnat", selected: true }).waitFor();
  assert.equal(await focusRing(), "solid", "focus ring after a key press");
  await page.waitForTimeout(300); // Past the panel fade: visibility flips when it ends.
  assert.equal(await page.getByRole("tabpanel").filter({ hasText: "Nahrajete nabídky" }).count(), 0, "inactive steps are hidden from AT");
  assert.equal(await page.locator(".si-l-how").evaluate((el) => el.offsetHeight), heightBefore);
  console.log("PASS process rail: click, keyboard, focus ring, stable height");

  // Trust states: each one swaps the value and its explanation.
  await page.getByRole("tab", { name: "Ke kontrole" }).click();
  await page.locator(".si-l-specimen[data-state='active']", { hasText: "78,90" }).waitFor();
  await page.keyboard.press("ArrowRight");
  await page.locator(".si-l-specimen[data-state='active']", { hasText: "Nepočítáme s\u00a0nulou" }).waitFor();
  console.log("PASS trust states: value and explanation follow the selection");

  // Provenance: a real disclosure, closed by default and reachable from the keyboard.
  const source = page.locator(".si-mvC-source");
  const detail = page.locator(".si-mvC-detail");
  await page.mouse.move(0, 0);
  assert.equal(await source.getAttribute("aria-expanded"), "false");
  await detail.waitFor({ state: "hidden" });
  await source.focus();
  await page.keyboard.press("Enter");
  assert.equal(await source.getAttribute("aria-expanded"), "true");
  await detail.waitFor({ state: "visible" });
  await page.keyboard.press("Enter");
  await detail.waitFor({ state: "hidden" });
  await source.hover();
  await detail.waitFor({ state: "visible" });
  await page.mouse.move(0, 0);
  console.log("PASS provenance: keyboard disclosure and mouse hover");

  // Normalisation: keyboard focus plays the same collapse as hover.
  const roll = page.locator(".si-mvB-roll svg");
  const open = await roll.evaluate((el) => getComputedStyle(el).clipPath);
  await page.locator(".si-mvB").focus();
  await page.waitForTimeout(600);
  assert.notEqual(await roll.evaluate((el) => getComputedStyle(el).clipPath), open);
  console.log("PASS normalisation: collapses on focus");

  // Reduced motion: state still changes, nothing travels.
  const calm = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await calm.goto(base, { waitUntil: "networkidle" });
  for (const selector of [".si-l-railPuck", ".si-l-segThumb", ".si-mvC-group", ".si-mvB-roll svg", ".si-file"]) {
    const property = await calm.locator(selector).first().evaluate((el) => getComputedStyle(el).transitionProperty);
    assert.match(property, /^(all|none)$|^opacity/, `${selector} moves under reduced motion: ${property}`);
    assert.equal(await calm.locator(selector).first().evaluate((el) => getComputedStyle(el).transitionDuration), "0s", selector);
  }
  await calm.getByRole("tab", { name: "Porovnat" }).click();
  await calm.getByRole("heading", { name: "Porovnáte dodavatele" }).waitFor();
  await calm.close();
  console.log("PASS reduced motion: no movement, state still changes");

  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.goto(base, { waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `overflow at ${width}`);
    assert.equal(await page.locator("h1").count(), 1);
    assert.equal(await page.locator(".si-l-railStep").count(), 4);
    assert.equal(await page.locator(".si-l-seg [role=tab]").count(), 3);
    console.log(`PASS ${width}x${height}: no overflow`);
  }

  assert.deepEqual(errors, []);
  console.log("PASS no console or page errors");
} finally {
  await browser.close();
}
