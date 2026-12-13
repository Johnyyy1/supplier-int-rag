// Procurement workflow in a real browser against a seeded DISPOSABLE database
// (see e2e/seed-procurement.ts): confirm a match → create request → compare →
// inspect → export, on desktop and mobile, with keyboard-only product entry.
// Env: E2E_BASE, E2E_PROJECT (seeded project id), E2E_SCREENSHOTS (optional dir).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { chromium } from "playwright";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const projectId = process.env.E2E_PROJECT;
if (!projectId) throw new Error("E2E_PROJECT is required");
const shots = process.env.E2E_SCREENSHOTS;
const browser = await chromium.launch({ channel: "chrome" });
const auth = process.env.E2E_AUTH_USERNAME ? { httpCredentials: { username: process.env.E2E_AUTH_USERNAME, password: process.env.E2E_AUTH_PASSWORD ?? "" } } : {};
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "cs-CZ", acceptDownloads: true, ...auth });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
// The validation step deliberately triggers a 400; any other console error fails the run.
page.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
const shot = (name, p = page) => shots && p.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
const step = async (name, fn) => { process.stdout.write(`… ${name}\n`); await fn(); };

try {
  await step("confirm the pending cable match in the existing matching UI", async () => {
    await page.goto(`${base}/projects/${projectId}`);
    await page.getByRole("heading", { name: "Nákupní požadavky" }).waitFor();
    await page.getByRole("button", { name: /Rozhodnout\s*: CYKY-J 3x2,5 kabel/ }).click();
    await page.getByLabel("Důvod rozhodnutí").fill("Stejný výrobce a kód PRAKAB 1257103, ověřeno v katalogu");
    await page.getByRole("button", { name: "Potvrdit shodu" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await shot("01-project");
  });

  await step("offer terms are shown, unknown terms flagged", async () => {
    const terms = page.getByRole("region", { name: "Obchodní podmínky nabídek" });
    await terms.getByText("Kabely Europe").waitFor();
    assert.equal(await terms.getByText("Neúplné").count(), 1, "only the offer without terms is incomplete");
  });

  await step("create a request", async () => {
    await page.getByRole("button", { name: "Nový požadavek" }).click();
    await page.getByLabel("Název").fill("Rozvaděč RH1 – jističe a kabely");
    await page.getByRole("button", { name: "Založit" }).click();
    await page.waitForURL(/\/procurement\//);
    await page.getByRole("heading", { name: "Požadované produkty" }).waitFor();
  });

  await step("add products with the keyboard only", async () => {
    const search = page.getByLabel("Přidat produkt z katalogu");
    for (const [query, name] of [["jistič", /Jistič/], ["cyky", /CYKY/], ["tango", /Zásuvka Tango/]]) {
      await search.fill(query);
      const result = page.getByRole("list", { name: "Nalezené produkty" }).getByRole("button", { name }).first();
      await result.waitFor();
      await search.focus();
      await page.keyboard.press("Tab");
      assert.ok(await result.evaluate((el) => el === document.activeElement), `Tab reaches the first ${query} result`);
      await page.keyboard.press("Enter");
    }
    assert.equal(await page.getByRole("table", { name: "Řádky požadavku" }).locator("tbody tr").count(), 3);
  });

  await step("invalid quantity is explained, not saved", async () => {
    const qty = page.getByLabel(/^Množství – Jistič/);
    await qty.fill("-5");
    await page.getByRole("button", { name: "Uložit verzi" }).click();
    await page.getByRole("alert").filter({ hasText: /Neplatné číslo|větší než nula/ }).waitFor();
    await shot("02-validation");
  });

  await step("quantities, units and a documented exchange rate", async () => {
    await page.getByLabel(/^Množství – Jistič/).fill("25");
    await page.getByLabel(/^Množství – (CYKY|Cable)/).fill("150");
    await page.getByLabel(/^Jednotka – (CYKY|Cable)/).click();
    await page.getByRole("option", { name: "m", exact: true }).click();
    await page.getByLabel(/^Množství – Zásuvka/).fill("10");
    await page.getByText("Omezení a srovnávací základ").click();
    await page.getByRole("button", { name: "Přidat kurz" }).click();
    await page.getByLabel("Kurz 1: hodnota").fill("25,10");
    await page.getByLabel("Kurz 1: zdroj").fill("ČNB");
    await page.getByLabel("Kurz 1: datum").fill("2026-12-11");
    await page.getByRole("button", { name: "Uložit a porovnat" }).click();
    await page.getByRole("heading", { name: "Scénáře nákupu" }).waitFor();
    // The app scrolls inside <main>: a tall viewport lets one screenshot hold the whole comparison.
    if (shots) {
      await page.setViewportSize({ width: 1440, height: 4200 });
      await page.getByRole("region", { name: "Porovnání" }).screenshot({ path: path.join(shots, "03-comparison.png") });
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
  });

  let uiTotal;
  await step("comparison shows statuses, exclusions and never a fabricated total", async () => {
    const scenarios = page.getByRole("region", { name: "Scénáře nákupu" });
    assert.ok(await scenarios.locator("tbody tr").count() >= 3, "lowest, single, max two (and preferred if set)");
    const matrix = page.getByRole("region", { name: /Produkty × dodavatelé/ });
    await matrix.getByText("Vyloučeno").first().waitFor();
    await matrix.getByText(/Jen kandidát podle podobnosti/).first().waitFor();
    const lowest = scenarios.locator("tbody tr").first();
    uiTotal = (await lowest.locator("td").nth(1).innerText()).trim();
    const status = await lowest.locator("td").first().innerText();
    if (/Chybí údaje/.test(status)) assert.equal(uiTotal, "—", "no total without known terms");
  });

  await step("export reconciles with the screen", async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export XLSX" }).click()]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await readFile(await download.path()));
    assert.deepEqual(wb.worksheets.map((w) => w.name), ["Souhrn", "Požadavek", "Produkty", "Dodavatelé", "Alokace", "Chybějící údaje", "Zdroje", "Předpoklady"]);
    const summary = wb.getWorksheet("Souhrn");
    const firstScenario = summary.getSheetValues().find((r) => r && /Nejnižší ověřený náklad/.test(String(r[1])));
    const exported = firstScenario[7];
    if (uiTotal === "—") assert.equal(exported ?? null, null);
    else {
      const screen = uiTotal.replace(/\s|CZK/g, "").replace(",", ".").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
      assert.equal(screen, String(exported), "same total on screen and in XLSX");
    }
  });

  await step("reproducible: comparing again reuses the stored result", async () => {
    await page.getByRole("button", { name: "Porovnat nabídky" }).click();
    await page.getByText("Vstupy se nezměnily").waitFor();
  });

  await step("mobile layout has no page-level horizontal overflow", async () => {
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "cs-CZ", isMobile: true, hasTouch: true, ...auth });
    const m = await mobile.newPage();
    m.on("pageerror", (e) => errors.push(e.message));
    await m.goto(page.url());
    await m.getByRole("heading", { name: "Scénáře nákupu" }).waitFor();
    // Wide tables scroll inside their own containers; the page and <main> must not.
    const overflow = await m.evaluate(() => {
      const main = document.querySelector("main");
      return Math.max(document.scrollingElement.scrollWidth - window.innerWidth, main.scrollWidth - main.clientWidth);
    });
    assert.ok(overflow <= 1, `page overflows by ${overflow}px`);
    const clipped = await m.evaluate(() => [...document.querySelectorAll("main input, main textarea")].filter((e) => !e.closest(".overflow-x-auto") && e.getBoundingClientRect().right > window.innerWidth + 1).length);
    assert.equal(clipped, 0, "no form field extends past the viewport");
    await shot("04-mobile", m);
    if (shots) await m.getByRole("region", { name: "Scénáře nákupu" }).screenshot({ path: path.join(shots, "05-mobile-scenarios.png") });
    await mobile.close();
  });

  assert.deepEqual(errors, [], "no page or console errors");
  console.log("procurement e2e: ok");
} finally {
  await browser.close();
}
