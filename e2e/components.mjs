// Run against `npm run dev`: E2E_BASE=http://localhost:3000 node e2e/components.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${process.env.E2E_BASE ?? "http://localhost:3000"}/dev/components`);
  await page.getByRole("heading", { name: "Základy rozhraní" }).waitFor();
  const load = page.getByRole("button", { name: "Test načítání", exact: true });
  const before = await load.boundingBox();
  await load.click();
  assert.equal(await load.getAttribute("aria-busy"), "true");
  assert.equal(await load.isDisabled(), true);
  const after = await load.boundingBox();
  assert.equal(after.width, before.width, "loading must preserve button width");
  assert.equal(after.height, before.height, "loading must preserve button height");
  await page.getByRole("button", { name: "Obnovit", exact: true }).click();
  await load.focus();
  await page.keyboard.down("Space");
  assert.equal(await load.evaluate(el => getComputedStyle(el).scale), "none", "keyboard activation must not scale");
  await page.keyboard.up("Space");
  await page.getByRole("button", { name: "Obnovit", exact: true }).click();
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"]) {
      const toggle = page.getByRole("button", { name: theme === "dark" ? "Tmavý režim" : "Světlý režim", exact: true });
      if (await toggle.count()) await toggle.click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${theme} ${width}: page overflow`);
      await page.getByRole("button", { name: "Možnosti", exact: true }).click();
      await page.getByRole("menu").waitFor();
      assert.equal(await page.getByRole("menu").evaluate(el => getComputedStyle(el).colorScheme), theme);
      await page.waitForTimeout(250);
      if (width === 1280) await page.screenshot({ path: `/tmp/components-menu-${theme}.png` });
      await page.keyboard.press("ArrowDown");
      assert.equal(await page.getByRole("menu").evaluate(el => el.contains(document.activeElement)), true);
      await page.keyboard.press("Escape");
      await page.getByRole("menu").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Otevřít dialog", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await page.waitForTimeout(250);
      if (width === 1280) await page.screenshot({ path: `/tmp/components-dialog-${theme}.png` });
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.screenshot({ path: `/tmp/components-${theme}-${width}.png`, fullPage: true });
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await page.locator('.button-spinner').first().evaluate(el => getComputedStyle(el).animationName), "none");
  assert.deepEqual(errors, []);
  console.log("PASS loading stability, accessible names, keyboard press/menu/dialog, themes, 1280/375/320px, reduced motion, no page errors");
} finally {
  await browser.close();
}
