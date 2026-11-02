// Run against the dev server: E2E_BASE=http://localhost:3000 node e2e/landing.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.E2E_BASE ?? "http://localhost:3000";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ locale: "cs-CZ", viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(base, { waitUntil: "networkidle" });
  const trigger = page.getByRole("button", { name: "Vypínací schopnost neuvedena" });
  const dialog = page.getByRole("dialog", { name: "Je to také 6 kA?" });
  await trigger.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /nelze potvrdit/);
  assert.match(await dialog.innerText(), /Dodavatel B vypínací schopnost neuvádí/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.classList.contains("si-review-missing"));
  // Shift-Tab and Tab must open the explanation on keyboard focus alone.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await dialog.waitFor();
  assert.equal(await trigger.evaluate((el) => el.matches(":focus-visible")), true);
  assert.equal(await dialog.evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
  await page.getByRole("button", { name: "Zavřít vysvětlení" }).focus();
  assert.equal(await page.getByRole("button", { name: "Zavřít vysvětlení" }).evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.classList.contains("si-review-missing"));
  await page.keyboard.press("Tab");
  assert.equal(await trigger.evaluate((el) => el === document.activeElement), false, "Tab can leave the example");
  await trigger.click();
  await dialog.waitFor();
  await page.locator("#principles-title").click();
  await dialog.waitFor({ state: "hidden" });
  console.log("PASS popover: pointer, focus, Escape, close, Tab exit, outside click");

  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.goto(base, { waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `overflow at ${width}`);
    assert.deepEqual(await page.locator(".si-process-flow h3").allTextContents(), ["Nahrát", "Vytěžit", "Ověřit", "Porovnat"]);
    assert.ok(await page.locator(".si-l-how").evaluate((el) => el.offsetHeight < (innerWidth < 768 ? 900 : 700)), "compact process");
    assert.equal(await page.locator(".si-process button, .si-process [role=tab]").count(), 0);
    await trigger.click();
    await dialog.waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `popover fits ${width}`);
    await page.keyboard.press("Escape");
    console.log(`PASS ${width}x${height}: compact process, no overflow, popover fits`);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await trigger.click();
  await dialog.waitFor();
  for (const locator of [trigger, dialog]) {
    assert.equal(await locator.evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
    assert.equal(await locator.evaluate((el) => getComputedStyle(el).animationName), "none");
  }
  await page.keyboard.press("Escape");
  console.log("PASS reduced motion: explanation works without motion");
  assert.deepEqual(errors, []);
  console.log("PASS no page errors");
} finally {
  await browser.close();
}
