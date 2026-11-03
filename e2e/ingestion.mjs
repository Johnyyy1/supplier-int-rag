// End-to-end acceptance for the real ingestion pipeline. Needs a running app
// (E2E_BASE, default http://localhost:3123) and `npm run worker` with a real
// extraction provider. Nothing is mocked; with a local model this takes minutes.
//   node e2e/ingestion.mjs            full flow, writes the project id to .data/e2e-project
//   node e2e/ingestion.mjs --verify   after restarting app and worker: data still there
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const fixtures = new URL("../eval/fixtures/", import.meta.url).pathname;
const stateFile = ".data/e2e-project";
const timeout = Number(process.env.E2E_PROCESSING_TIMEOUT_MS ?? 15 * 60 * 1000);
const FINAL = /Ke kontrole|Zpracováno|Selhalo/;

const browser = await chromium.launch({ channel: "chrome" });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "cs-CZ",
  ...(process.env.E2E_AUTH_USERNAME ? { httpCredentials: { username: process.env.E2E_AUTH_USERNAME, password: process.env.E2E_AUTH_PASSWORD ?? "" } } : {}) })).newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const step = (message) => console.log(`✓ ${message}`);

async function waitForStatus(row, pattern) {
  await row.getByText(pattern).first().waitFor({ timeout });
}

try {
  if (process.argv.includes("--verify")) {
    const projectId = readFileSync(stateFile, "utf8").trim();
    await page.goto(`${base}/projects/${projectId}`);
    const offers = page.locator("section", { has: page.getByRole("heading", { name: "Extrahované nabídky" }) });
    await offers.getByRole("link", { name: "Elektro Novák s.r.o." }).waitFor();
    await offers.getByRole("link", { name: "KabelShop CZ a.s." }).waitFor();
    step("after restart, both extracted offers are still in the project");
    await offers.getByRole("link", { name: "Elektro Novák s.r.o." }).click();
    await page.getByRole("heading", { name: "Extrahované položky" }).waitFor();
    assert.ok((await page.locator("article").count()) >= 6);
    step("after restart, extracted line items still load");
  } else {
    // 1. Create a purchasing project with a real PDF offer.
    if (process.argv.includes("--resume")) {
      await page.goto(`${base}/projects/${readFileSync(stateFile, "utf8").trim()}`);
    } else {
    await page.goto(`${base}/projects/new`);
    await page.getByLabel("Název projektu").fill(`E2E nákup kabelů ${new Date().toISOString().slice(0, 16)}`);
    await page.locator('input[type="file"]').setInputFiles(`${fixtures}elektro-novak-nabidka.pdf`);
    await page.getByPlaceholder("Dodavatel").fill("Elektro Novák s.r.o.");
    await page.getByRole("button", { name: "Založit projekt" }).click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
    }
    const projectId = page.url().split("/").pop();
    mkdirSync(".data", { recursive: true });
    writeFileSync(stateFile, projectId);
    step(`project created: ${projectId}`);

    // 2. The upload is associated with the supplier and processed server-side.
    const documents = page.locator("section", { has: page.getByRole("heading", { name: "Dokumenty" }) });
    const pdfRow = documents.locator("li", { hasText: "elektro-novak-nabidka.pdf" });
    await pdfRow.getByText("Elektro Novák s.r.o.").waitFor();
    const initial = await pdfRow.innerText();
    assert.match(initial, /Ve frontě|Čte se soubor|Extrahují se data|Ke kontrole|Zpracováno/);
    step(`PDF status observed: ${initial.match(/Ve frontě|Čte se soubor|Extrahují se data|Ke kontrole|Zpracováno/)[0]}`);
    await waitForStatus(pdfRow, FINAL);
    assert.doesNotMatch(await pdfRow.innerText(), /Selhalo/);
    step(`PDF finished: ${(await pdfRow.innerText()).match(FINAL)[0]}`);

    // 3. Open the completed document: real line items with source references.
    await pdfRow.getByRole("link", { name: "elektro-novak-nabidka.pdf" }).click();
    await page.getByRole("heading", { name: "Extrahované položky" }).waitFor();
    const items = page.locator("article");
    assert.ok((await items.count()) >= 6, `expected ≥ 6 items, got ${await items.count()}`);
    const cable = items.filter({ hasText: "CYKY-J 3x2,5" }).first();
    assert.match(await cable.innerText(), /1 850,00 CZK \/ 100 m/);
    assert.match(await cable.innerText(), /18,50 CZK \/ m \(vypočteno\)/);
    await cable.getByText(/Zdrojové reference/).click();
    assert.match(await cable.innerText(), /Strana 1, řádek \d+/);
    assert.match(await cable.innerText(), /Text v dokumentu: „1 850,00“/);
    step("line items show prices, units, derived per-metre price and page/line sources");
    const onRequest = items.filter({ hasText: "LV 18x13" }).first();
    assert.match(await onRequest.innerText(), /Cena neuvedena/);
    assert.match(await onRequest.innerText(), /Ke kontrole/);
    step("price 'na dotaz' stays missing and is flagged for review");
    const download = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Stáhnout originál" }).click()]);
    assert.equal(download[0].suggestedFilename(), "elektro-novak-nabidka.pdf");
    step("original file downloads through the authenticated route");

    // 4. Add an XLSX price list from another supplier and an unreadable scan.
    await page.goto(`${base}/projects/${projectId}`);
    await page.getByRole("button", { name: "Přidat nabídky" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles([`${fixtures}kabelshop-cenik.xlsx`, `${fixtures}sken-nabidka.pdf`]);
    await dialog.getByPlaceholder("Dodavatel").nth(0).fill("KabelShop CZ a.s.");
    await dialog.getByPlaceholder("Dodavatel").nth(1).fill("Sken Elektro s.r.o.");
    await dialog.getByRole("button", { name: "Přidat nabídky" }).click();
    await dialog.waitFor({ state: "hidden" });
    const xlsxRow = documents.locator("li", { hasText: "kabelshop-cenik.xlsx" });
    const scanRow = documents.locator("li", { hasText: "sken-nabidka.pdf" });
    await waitForStatus(scanRow, /Selhalo/);
    assert.match(await scanRow.innerText(), /OCR/);
    step("scanned PDF fails honestly: OCR required");
    await waitForStatus(xlsxRow, FINAL);
    assert.doesNotMatch(await xlsxRow.innerText(), /Selhalo/);
    step(`XLSX finished: ${(await xlsxRow.innerText()).match(FINAL)[0]}`);

    // 5. Both offers appear in the project.
    const offers = page.locator("section", { has: page.getByRole("heading", { name: "Extrahované nabídky" }) });
    await offers.getByRole("link", { name: "Elektro Novák s.r.o." }).waitFor();
    await offers.getByRole("link", { name: "KabelShop CZ a.s." }).waitFor();
    step("both suppliers' offers appear in the project");

    // 6. Real uploads are listed alongside, and distinct from, demo documents.
    await page.goto(`${base}/documents`);
    const real = page.locator("tbody tr", { hasText: "kabelshop-cenik.xlsx" }).first();
    await real.waitFor();
    assert.match(await real.innerText(), /Nahraný soubor/);
    assert.ok((await page.locator("tbody tr", { hasText: "Ukázka" }).count()) > 0);
    step("documents library separates uploaded files from demo fixtures");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
