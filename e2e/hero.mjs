// Against a production server: E2E_BASE=http://localhost:3123 node e2e/hero.mjs
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ locale: "cs-CZ" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const base = process.env.E2E_BASE ?? "http://localhost:3123";
const output = process.env.HERO_SCREENSHOTS ?? "/tmp/supplier-hero";
await mkdir(output, { recursive: true });
try {
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    assert.equal((await page.goto(base)).status(), 200);
    await page.evaluate(() => document.fonts.ready);
    await page.locator(".si-hero-previewStage").evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const metrics = await page.evaluate(() => {
      const title = document.querySelector("h1");
      const style = getComputedStyle(title);
      return { centered: style.textAlign === "center", headerClear: getComputedStyle(document.querySelector("header")).backgroundColor === "rgba(0, 0, 0, 0)", glass: getComputedStyle(document.querySelector(".si-hero-navPill")).backdropFilter.includes("blur"), overflow: document.documentElement.scrollWidth > innerWidth, size: parseFloat(style.fontSize), lines: title.clientHeight / parseFloat(style.lineHeight) };
    });
    assert.equal(metrics.centered, true);
    assert.equal(metrics.headerClear, true);
    assert.equal(metrics.glass, true);
    assert.equal(metrics.overflow, false, `overflow at ${width}`);
    assert.ok(metrics.size >= 30, `hero stylesheet loaded at ${width}`);
    assert.ok(metrics.lines < 2.1, `two-line headline at ${width}`);
    assert.equal(await page.locator("#hero-preview tbody tr").count(), 6);
    assert.ok(await page.locator("#hero-preview details").evaluate(el => el.getBoundingClientRect().top >= document.querySelector("#hero-preview table").getBoundingClientRect().bottom), `source does not cover table at ${width}`);
    await page.screenshot({ path: `${output}/${width}.png` });
    console.log(`PASS ${width}px: no overflow, two-line heading, six comparison rows`);
  }
  const nav = page.getByRole("navigation", { name: "Hlavní navigace" });
  const active = () => nav.locator('[aria-current="location"]').getAttribute("href");
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; scrollTo(0, 0); });
    await page.waitForFunction(() => document.querySelector('.si-hero-navPill [aria-current]')?.getAttribute('href') === '#prehled');
    assert.equal(await active(), "#prehled");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    for (const id of ["produkt", "jak-to-funguje", "produkt", "prehled"]) {
      await nav.locator(`[href="#${id}"]`).focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(id => document.querySelector('.si-hero-navPill [aria-current]')?.getAttribute('href') === `#${id}`, id);
      await page.waitForTimeout(320);
      const aligned = await nav.evaluate(el => {
        const a = el.querySelector('[aria-current]').getBoundingClientRect();
        const b = el.querySelector('.si-hero-navBubble').getBoundingClientRect();
        return Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1;
      });
      assert.ok(aligned, `bubble aligns at ${width}px / ${id}`);
    }
    // Cross the section boundary, then oscillate inside the dead band.
    await page.evaluate(() => {
      const top = document.getElementById('produkt').getBoundingClientRect().top + scrollY;
      scrollTo(0, top - Math.max(150, innerHeight * .28) + 14);
    });
    await page.waitForFunction(() => document.querySelector('.si-hero-navPill [aria-current]')?.getAttribute('href') === '#produkt');
    for (const delta of [-8, 5, -4, 5]) {
      await page.evaluate(d => scrollBy(0, d), delta);
      await page.waitForTimeout(40);
      assert.equal(await active(), "#produkt", "no flicker within dead band");
    }
    assert.equal(await page.locator('header').evaluate(el => Math.round(el.getBoundingClientRect().top)), 0);
    console.log(`PASS ${width}px: keyboard navigation, bubble alignment, scroll spy, hysteresis, sticky header`);
  }
  const source = page.locator("#hero-preview details");
  await source.locator("summary").focus();
  await page.keyboard.press("Enter");
  assert.equal(await source.getAttribute("open"), null);
  await page.keyboard.press("Enter");
  assert.notEqual(await source.getAttribute("open"), null);
  const light = page.locator(".si-hero-artworkBase");
  assert.equal(await page.locator(".si-hero-artwork img").count(), 0);
  assert.notEqual(await light.evaluate(el => getComputedStyle(el).animationName), "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await light.evaluate(el => getComputedStyle(el).animationName), "none");
  assert.equal(await page.locator(".si-hero-previewStage").evaluate(el => getComputedStyle(el).animationName), "none");
  assert.equal(await page.locator(".si-hero-navBubble").evaluate(el => getComputedStyle(el).transitionDuration), "0s");
  await page.getByRole("link", { name: "Vyzkoušet demo" }).first().click();
  await page.waitForURL("**/dashboard");
  assert.deepEqual(errors, []);
  console.log("PASS keyboard source disclosure, reduced motion, demo navigation, no page errors");
} finally {
  await browser.close();
}
