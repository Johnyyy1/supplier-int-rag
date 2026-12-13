import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "cs-CZ",
  ...(process.env.E2E_AUTH_USERNAME ? { httpCredentials: { username: process.env.E2E_AUTH_USERNAME, password: process.env.E2E_AUTH_PASSWORD ?? "" } } : {}),
});
const page = await context.newPage();
const base = process.env.E2E_BASE ?? "http://localhost:3123";
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(base + "/suppliers");
  await page.waitForLoadState("networkidle");
  await page.getByRole("searchbox").fill("voltana");
  await page.waitForFunction(
    () => document.querySelectorAll("tbody tr").length === 1,
  );
  assert.equal(await page.locator("tbody tr").count(), 1);
  await page.getByRole("searchbox").fill("zzz");
  await page.getByRole("button", { name: "Zrušit filtry" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll("tbody tr").length === 5,
  );
  assert.equal(await page.locator("tbody tr").count(), 5);
  await page
    .locator("main")
    .getByRole("link", { name: "Voltana CZ a.s.", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Voltana CZ a.s.", exact: true })
    .waitFor();
  await page
    .locator("main")
    .getByRole("link", {
      name: "Voltana_nabidka_NA-2026-1184.pdf",
      exact: true,
    })
    .first()
    .click();
  await page
    .getByRole("heading", {
      level: 1,
      name: "Voltana_nabidka_NA-2026-1184.pdf",
    })
    .waitFor();
  await page.getByText("Originální soubor není k dispozici").waitFor();
  await page.locator("summary").first().click();
  await page.locator("details[open]").getByRole("link").first().waitFor();
  await page.getByRole("link", { name: "Otevřít porovnání" }).click();
  await page.waitForURL("**/projects/**");
  await page.goto(base + "/suppliers");
  await page.waitForLoadState("networkidle");
  await page
    .getByRole("button", { name: "Nový dodavatel", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Uložit dodavatele" }).click();
  await dialog.getByText("Zadejte název dodavatele.").waitFor();
  await dialog.getByLabel("Název dodavatele").fill("Testovací dodavatel");
  await dialog.getByLabel("Kontaktní e-mail").fill("test@example.com");
  await dialog.getByRole("button", { name: "Uložit dodavatele" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page
    .locator("main")
    .getByRole("link", { name: "Testovací dodavatel", exact: true })
    .click();
  await page
    .getByRole("heading", { level: 1, name: "Testovací dodavatel" })
    .waitFor();
  const supplierUrl = page.url();
  await page.getByRole("button", { name: "Upravit", exact: true }).click();
  dialog = page.getByRole("dialog");
  assert.equal(
    await dialog.getByLabel("Kontaktní e-mail").inputValue(),
    "test@example.com",
  );
  await dialog.getByLabel("Název dodavatele").fill("Testovací upravený");
  await dialog.getByRole("button", { name: "Uložit dodavatele" }).click();
  await page.getByRole("heading", { name: "Testovací upravený" }).waitFor();
  await page.getByRole("button", { name: "Akce: Testovací upravený" }).click();
  await page.getByRole("menuitem", { name: "Odstranit dodavatele" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Zrušit" })
    .click();
  await page.getByRole("heading", { name: "Testovací upravený" }).waitFor();
  await page.goto(base + "/documents");
  await page.waitForLoadState("networkidle");
  await page.getByRole("searchbox").fill("voltana");
  assert.ok((await page.locator("tbody tr").count()) > 0);
  await page.getByRole("button", { name: "Zrušit filtry" }).click();
  await page.getByRole("combobox", { name: "Typ souboru" }).click();
  await page.getByRole("option", { name: "PDF", exact: true }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll("tbody tr")].every((r) =>
      r.textContent.includes("PDF"),
    ),
  );
  await page.getByRole("button", { name: "Zrušit filtry" }).click();
  await page.getByRole("button", { name: "Přidat dokumenty" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Projekt pro dokumenty" }).click();
  // Demo projects keep metadata-only uploads; own projects (listed first) would really upload.
  await page.getByRole("option", { name: /\(ukázka\)/ }).first().click();
  await dialog.locator("input[type=file]").setInputFiles({
    name: "test-record.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("a;b"),
  });
  await dialog.locator("input[list]").fill("Testovací upravený");
  await dialog.getByRole("button", { name: "Uložit metadata" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page
    .locator("main")
    .getByRole("link", { name: "test-record.csv", exact: true })
    .click();
  await page
    .getByRole("heading", { level: 1, name: "test-record.csv" })
    .waitFor();
  await page
    .getByRole("link", { name: "Testovací upravený", exact: true })
    .click();
  await page.waitForURL(supplierUrl);
  assert.equal(page.url(), supplierUrl);
  await page.getByRole("button", { name: "Akce: Testovací upravený" }).click();
  await page.getByRole("menuitem", { name: "Odstranit dodavatele" }).click();
  await page
    .getByRole("heading", { name: "Dodavatel má související záznamy" })
    .waitFor();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Zrušit" })
    .click();
  await page.goto(base + "/suppliers");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Nový dodavatel", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Název dodavatele").fill("Dočasný dodavatel");
  await dialog.getByRole("button", { name: "Uložit dodavatele" }).click();
  await dialog.waitFor({ state: "hidden" });
  const temporary = page.locator("main").getByRole("link", { name: "Dočasný dodavatel", exact: true });
  await temporary.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { level: 1, name: "Dočasný dodavatel" }).waitFor();
  await page.getByRole("button", { name: "Akce: Dočasný dodavatel" }).click();
  await page.getByRole("menuitem", { name: "Odstranit dodavatele" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Odstranit dodavatele", exact: true }).click();
  await page.waitForURL(base + "/suppliers");
  assert.equal(await page.locator("main").getByRole("link", { name: "Dočasný dodavatel", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Hledat v aplikaci" }).click();
  await page.getByRole("combobox", { name: "Hledat projekty a příkazy" }).fill("test-record.csv");
  await page.getByRole("option", { name: "test-record.csv" }).waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { level: 1, name: "test-record.csv" }).waitFor();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of [
      "/suppliers",
      "/documents",
      "/suppliers/voltana",
      "/documents/d-voltana-1",
    ]) {
      await page.goto(base + route);
      await page.waitForLoadState("networkidle");
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
        0,
        `${width} ${route}`,
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const scenario of ["empty", "loading", "error"]) {
    await page.evaluate((scenario) => localStorage.setItem("supplier-intelligence.demo.v1", JSON.stringify({ decisions: {}, drafts: [], uploads: [], supplierEdits: {}, removedSuppliers: [], scenario })), scenario);
    await page.goto(base + "/suppliers");
    await page.waitForLoadState("networkidle");
    if (scenario === "empty") await page.getByRole("heading", { name: "Zatím tu nejsou žádní dodavatelé" }).waitFor();
    if (scenario === "loading") await page.getByRole("status", { name: "Načítám záznamy" }).waitFor();
    if (scenario === "error") {
      await page.getByRole("button", { name: "Načíst znovu" }).click();
      await page.locator("main").getByRole("link", { name: "Voltana CZ a.s.", exact: true }).waitFor();
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS connected supplier/document journeys, validation, create/edit persistence, deletion protection, upload metadata and responsive widths",
  );
} finally {
  await browser.close();
}
