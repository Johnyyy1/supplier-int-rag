// Run with the same E2E_SEED and session as copilot.mjs. Edits stay unsaved.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { authedContext } from "./auth.mjs";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const seed = JSON.parse(process.env.E2E_SEED ?? "null");
assert.ok(seed?.requestId && seed?.projectId, "Use the disposable seed-copilot.ts fixture");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await authedContext(browser, { locale: "cs-CZ" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(base + "/procurement");
    await page.getByLabel("Projekt", { exact: true }).waitFor();
    const request = page.locator(`a[href="/procurement/${seed.requestId}"]`);
    await page.getByRole("heading", { name: "Obchodní podmínky nabídek" }).waitFor();
    if (!(await request.count())) {
      await page.getByLabel("Projekt", { exact: true }).click();
      await page.getByRole("option", { name: /Copilot/ }).click();
    }
    await request.click();
    const edit = page.getByRole("button", { name: "Upravit zadání" });
    await edit.waitFor();
    assert.equal(await edit.getAttribute("aria-expanded"), "false");
    const download = page.getByRole("link", { name: "Export XLSX" });
    const saved = await download.getAttribute("href");
    await edit.click();
    const qty = page.getByLabel(/^Množství – Jistič/);
    await qty.fill("81");
    await page.getByRole("button", { name: "Skrýt zadání" }).click();
    await page.getByText(/výsledky a export vycházejí/).waitFor();
    assert.equal(await download.getAttribute("href"), saved);
    await edit.click();
    assert.equal(await qty.inputValue(), "81");
    await page.getByRole("link", { name: "Ceny produktů" }).click();
    const search = page.getByLabel("Filtrovat produkty porovnání");
    await search.fill("xxxzzzz");
    await page.getByText("Hledaný produkt v porovnání není.").waitFor();
    await search.clear();
    assert.ok(await page.locator('[aria-labelledby="matrix-heading"] tbody tr').count() > 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  console.log("PASS procurement navigation, draft retention, export target and matrix filters at all widths");
} finally {
  await browser.close();
}
