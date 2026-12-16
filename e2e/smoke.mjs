// Demo walkthrough against a running build: `npm run build && npx next start -p 3123`, then `npm run test:e2e`.
// Uses the locally installed Chrome. Set E2E_BASE to target another URL.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { authedContext } from "./auth.mjs";

const B = process.env.E2E_BASE ?? "http://localhost:3123";
const P = "/projects/nakup-listopad-2026";
const browser = await chromium.launch({ channel: "chrome" });
const results = [];
let createdProjectWasPersisted = false;
const createdProjectName = `Test prosinec ${Date.now()}`;

async function t(name, fn) {
  try {
    await fn();
    results.push(["PASS", name]);
  } catch (error) {
    results.push(["FAIL", name, String(error.message).split("\n")[0].slice(0, 220)]);
  }
}
const eq = (a, b, m = "") => {
  if (a !== b) throw new Error(`${m} expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);
};
const ok = (v, m) => {
  if (!v) throw new Error(m);
};

const ctx = await authedContext(browser, { viewport: { width: 1440, height: 900 }, locale: "cs-CZ", acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(`PAGEERR ${e.message}`));

const rowNames = () => page.locator("table tbody tr td:nth-child(2) button span:first-child").allInnerTexts();
const count = () => page.locator("p[role=status]").innerText();
const panelClosed = async () => {
  await page.waitForTimeout(300);
  eq(await page.locator("#evidence-title").isVisible(), false, "panel closed");
};

await t("production CSP: scripts and connections only from this origin (violations fail the console check)", async () => {
  const csp = (await page.goto(`${B}/`)).headers()["content-security-policy"] ?? "";
  for (const directive of ["script-src 'self' 'unsafe-inline'", "connect-src 'self'", "frame-ancestors 'none'", "object-src 'none'"]) ok(csp.includes(directive), `CSP lacks ${directive}: ${csp}`);
});

await t("landing: Vyzkoušet demo opens the app", async () => {
  await page.goto(`${B}/`);
  await page.getByRole("link", { name: "Vyzkoušet demo" }).first().click();
  await page.waitForURL("**/dashboard");
});

await t("no dead ends: every route resolves, unknown project explains itself", async () => {
  for (const u of ["/sign-in", "/suppliers", "/documents", "/settings", "/projects", "/projects/new"]) {
    eq((await page.goto(B + u)).status(), 200, u);
  }
  await page.goto(`${B}/projects/neexistuje`);
  await page.getByText("Tento projekt jsme nenašli").waitFor();
});

await t("dashboard: project row opens its project", async () => {
  await page.goto(`${B}/dashboard`);
  await page.locator("table").getByRole("link", { name: "LED osvětlení haly Ostrava" }).click();
  await page.waitForURL("**/projects/led-osvetleni-hala");
  await page.getByRole("heading", { level: 1, name: "LED osvětlení" }).waitFor();
});

await t("command palette searches projects and navigates with the keyboard", async () => {
  await page.goto(`${B}/dashboard`);
  await page.getByRole("button", { name: "Hledat v aplikaci" }).click();
  const search = page.getByRole("combobox", { name: "Hledat projekty a příkazy" });
  await search.fill("rozvad");
  await page.getByRole("option", { name: "Rozvaděče a jištění" }).waitFor();
  eq(await page.getByRole("option", { name: "Rozvaděče a jištění" }).count(), 1, "filtered project");
  ok(await page.getByRole("option").count() > 1, "related document is searchable too");
  await search.press("Enter");
  await page.waitForURL("**/projects/rozvadece-sklad-brno");
});

await t("command shortcut, arrows, Escape, empty results and create action", async () => {
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Hledat projekty a příkazy" });
  await search.waitFor();
  await search.press("ArrowDown");
  eq(await page.getByRole("option", { selected: true }).count(), 1, "one selected option");
  await search.fill("nenalezenyprojekt");
  eq(await page.getByRole("option").count(), 0, "empty search");
  await search.press("Escape");
  await search.waitFor({ state: "hidden" });
  await page.keyboard.press("Meta+k");
  await search.fill("nove porovnani");
  await search.press("Enter");
  await page.getByRole("dialog", { name: "Nové porovnání" }).waitFor();
  await page.getByRole("button", { name: "Zrušit", exact: true }).click();
});

await t("shell: collapse, tooltips, account appearance and recent projects", async () => {
  await page.getByRole("button", { name: "Sbalit postranní panel" }).click();
  await page.waitForFunction(() => document.querySelector("#desktop-sidebar").clientWidth === 64);
  eq(await page.getByRole("complementary").evaluate(el => el.clientWidth), 64, "collapsed rail");
  await page.getByRole("complementary").getByRole("link", { name: "Dokumenty" }).hover();
  await page.getByRole("tooltip", { name: "Dokumenty" }).waitFor();
  await page.getByRole("button", { name: "Rozbalit postranní panel" }).click();
  await page.getByRole("button", { name: /Uživatelská nabídka/ }).last().click();
  await page.getByRole("menuitem", { name: /Přepnout světlý/ }).click();
  ok(await page.locator("html").evaluate(el => el.classList.contains("dark")), "dark theme enabled");
  await page.getByRole("button", { name: /Uživatelská nabídka/ }).last().click();
  await page.getByRole("menuitem", { name: /Přepnout světlý/ }).click();
  await page.keyboard.press("Control+k");
  await page.getByText("Nedávno otevřené", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
});

await page.goto(B + P);
await page.waitForLoadState("networkidle");

await t("search updates rows, including supplier wording", async () => {
  const search = page.getByRole("searchbox");
  await search.fill("CYKY");
  await page.waitForTimeout(100);
  eq((await rowNames()).length, 3, "CYKY rows");
  await search.fill("PUSH");
  await page.waitForTimeout(100);
  eq((await rowNames()).length, 1, "supplier text");
  await search.fill("zzz");
  await page.getByText("Pro „zzz“ jsme nic nenašli").waitFor();
  await page.getByRole("button", { name: "Zrušit filtry" }).first().click();
  eq((await rowNames()).length, 16, "cleared");
});

await t("price sort is numeric, cheapest first, unknowns last both ways", async () => {
  const best = page.locator("thead").getByRole("button", { name: "Nejnižší cena" });
  const read = async () => (await page.locator("tbody tr td:nth-child(5)").allInnerTexts()).map((text) => text.split("\n")[0]);
  const num = (s) => parseFloat(s.replace(/\s/g, "").replace(",", ".").replace("Kč", ""));
  try {
    await best.click();
    await page.waitForTimeout(100);
    let values = await read();
    const asc = values.filter((x) => /Kč/.test(x)).map(num);
    eq(JSON.stringify(asc), JSON.stringify([...asc].sort((x, y) => x - y)), "asc");
    ok(asc[0] < 10 && asc.at(-1) > 100, "numeric, not lexical");
    eq(values.at(-1), "Nelze určit", "unknown last asc");
    await best.click();
    await page.waitForTimeout(100);
    values = await read();
    const desc = values.filter((x) => /Kč/.test(x)).map(num);
    eq(JSON.stringify(desc), JSON.stringify([...desc].sort((x, y) => y - x)), "desc");
    eq(values.at(-1), "Nelze určit", "unknown last desc");
    eq(await page.locator('thead th[aria-sort="descending"]').count(), 1, "aria-sort");
  } finally {
    await page.reload();
    await page.waitForLoadState("networkidle");
  }
});

await t("supplier filter hides the column and recalculates best", async () => {
  await page.getByRole("button", { name: "Dodavatelé" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Voltana CZ a.s." }).click();
  await page.keyboard.press("Escape");
  eq(await page.locator("thead").getByText("Voltana").count(), 0, "column gone");
  const best = await page.locator("tbody tr", { hasText: "Kabel CYKY-J 3×2,5" }).locator("td:nth-child(5)").innerText();
  ok(best.includes("29,80"), `best without Voltana is Severka: ${best}`);
  await page.getByRole("button", { name: "Zrušit filtry" }).click();
});

await t("status filter narrows rows", async () => {
  await page.getByRole("button", { name: "Stav" }).first().click();
  await page.getByRole("menuitemcheckbox", { name: "Nespárováno" }).click();
  await page.keyboard.press("Escape");
  eq((await rowNames()).length, 1);
  ok((await count()).includes("1 z 16"), "count");
  await page.getByRole("button", { name: "Zrušit filtry" }).click();
});

await t("insight filters to the rows it cites", async () => {
  const insight = page.getByRole("button", { name: /shody čekají na ověření/ });
  await insight.click();
  eq((await rowNames()).length, 3);
  await insight.click();
  eq((await rowNames()).length, 16);
});

await t("row click opens evidence; Escape closes", async () => {
  await page.locator("tbody tr", { hasText: "Kabel CYKY-J 3×2,5" }).locator("td:nth-child(3)").click();
  const panel = page.getByRole("dialog", { name: "Kabel CYKY-J 3×2,5" });
  await panel.waitFor();
  await panel.getByText(/900,00 Kč ÷ 100\s*m = 29,00 Kč\/m/).waitFor();
  await panel.getByText("Voltana_nabidka_NA-2026-1184.pdf").waitFor();
  ok(await panel.getByText("Náklady na dopravu nejsou uvedeny.").isVisible(), "unknown listed");
  eq(await page.evaluate(() => document.activeElement?.id), "evidence-title", "focus moved");
  await page.keyboard.press("Escape");
  await panelClosed();
});

await t("price cell opens that offer; close button returns focus to the cell", async () => {
  await page.getByRole("button", { name: /^Kabelmont: 30,20/ }).focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog");
  await panel.getByText("kabelmont_export_2026-10.csv").waitFor();
  await panel.getByText("Řádek 5, sloupec cena").waitFor();
  await panel.getByRole("button", { name: "Zavřít důkazy" }).click();
  await panelClosed();
  ok(
    await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Kabelmont: 30,20")),
    "focus returned to cell",
  );
});

await t("Escape in an open menu closes only the menu", async () => {
  await page.locator("tbody tr", { hasText: "Kabel CYKY-J 3×2,5" }).locator("td:nth-child(3)").click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button", { name: "Akce pro Kabel CYKY-J 3×2,5" }).click();
  await page.getByRole("menu").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  ok(await page.locator("#evidence-title").isVisible(), "panel still open");
  await page.keyboard.press("Escape");
  await panelClosed();
});

await t("evidence panel does not outlive navigation away from the project", async () => {
  await page.locator("tbody tr", { hasText: "Kabel CYKY-J 3×2,5" }).locator("td:nth-child(3)").click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("link", { name: "Přehled", exact: true }).click();
  await page.waitForURL("**/dashboard");
  await page.getByRole("heading", { level: 1, name: "Přehled" }).waitFor();
  await page.waitForTimeout(350);
  eq(await page.getByRole("dialog").count(), 0, "panel gone on dashboard");
  await page.goto(B + P);
  await page.waitForLoadState("networkidle");
});

await t("confirming a match recalculates best price, badge and insight; undo restores", async () => {
  const row = page.locator("tbody tr", { hasText: "Jistič B16/1" });
  ok((await row.locator("td:nth-child(5)").innerText()).includes("84,50"), "before: Severka");
  await page.getByRole("button", { name: /^Voltana: 78,90/ }).click();
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Potvrdit shodu" }).click();
  await panel.getByText(/Potvrdil\(a\) Jana Nováková/).waitFor();
  ok((await row.locator("td:nth-child(5)").innerText()).includes("78,90"), "after: Voltana");
  await page.getByRole("tab", { name: /Párování produktů/ }).getByText("2", { exact: true }).waitFor();
  await page.getByRole("button", { name: /2 shody čekají/ }).waitFor();
  await panel.getByRole("button", { name: "Vrátit rozhodnutí" }).click();
  ok((await row.locator("td:nth-child(5)").innerText()).includes("84,50"), "undo restores");
  await page.keyboard.press("Escape");
  await panelClosed();
});

await t("matching tab: count equals badge, decision survives reload, undo works", async () => {
  await page.getByRole("tab", { name: /Párování produktů/ }).click();
  ok(page.url().includes("tab=matching"), "url");
  await page.getByRole("button", { name: "Ke kontrole (3)" }).waitFor();
  await page.getByRole("button", { name: "Zamítnout" }).first().click();
  await page.getByRole("button", { name: "Ke kontrole (2)" }).waitFor();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Ke kontrole (2)" }).waitFor();
  await page.getByRole("button", { name: "Rozhodnuté (1)" }).click();
  await page.getByRole("button", { name: "Vrátit rozhodnutí" }).click();
  await page.getByRole("button", { name: "Ke kontrole (3)" }).waitFor();
});

await t("every tab renders", async () => {
  for (const [name, text] of [
    ["Přehled", "Nákup od jednoho dodavatele"],
    ["Dokumenty", "Severka_cenik_listopad_2026.xlsx"],
    ["AI analýza", "nepíše je jazykový model"],
    ["Porovnání", "Postřehy"],
  ]) {
    await page.getByRole("tab", { name, exact: true }).click();
    await page.getByText(text).first().waitFor({ timeout: 3000 });
  }
});

await t("CSV export downloads the real comparison", async () => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exportovat CSV" }).click(),
  ]);
  const csv = readFileSync(await download.path(), "utf8");
  ok(download.suggestedFilename().endsWith("-ukazka.csv"), "filename");
  eq(csv.charCodeAt(0), 0xfeff, "BOM");
  eq(csv.trim().split("\r\n").length, 17, "header plus 16 rows");
  ok(csv.includes("Voltana: Strana 1, řádek 9"), "sources");
});

await t("row selection exports only the selection", async () => {
  await page.getByRole("checkbox", { name: "Vybrat Kabel CYKY-J 3×1,5" }).click();
  await page.getByRole("checkbox", { name: "Vybrat Jistič B16/1, 6 kA" }).click();
  await page.getByText("Vybráno: 2").waitFor();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exportovat výběr" }).click(),
  ]);
  eq(readFileSync(await download.path(), "utf8").trim().split("\r\n").length, 3, "2 rows");
  await page.getByRole("button", { name: "Zrušit výběr" }).click();
});

await t("add offers: rejects bad files, requires a supplier, never claims parsing", async () => {
  await page.getByRole("button", { name: "Přidat nabídky" }).click();
  const dialog = page.getByRole("dialog", { name: "Přidat nabídky" });
  await dialog.getByRole("button", { name: "Přidat nabídky" }).click();
  await dialog.getByText("Vyberte alespoň jeden soubor.").waitFor();
  const input = dialog.locator("input[type=file]");
  await input.setInputFiles({ name: "virus.exe", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await dialog.getByText("virus.exe: nahrajte soubor PDF, XLSX nebo CSV.").waitFor();
  await input.setInputFiles({ name: "cenik.csv", mimeType: "text/csv", buffer: Buffer.from("a;b") });
  await dialog.getByRole("button", { name: "Přidat nabídky" }).click();
  await dialog.getByText("Přiřaďte souboru dodavatele.").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-invalid") === "true", null, { timeout: 2000 });
  await page.keyboard.type("Severka Elektro s.r.o.");
  await dialog.getByRole("button", { name: "Přidat nabídky" }).click();
  await page.getByRole("tab", { name: "Dokumenty", exact: true }).click();
  await page.getByText("cenik.csv").waitFor();
  await page.getByText("Soubor nebyl zpracován ani odeslán. Extrakce vyžaduje backend.").waitFor();
});

await t("new comparison: validates, creates a project that says it has no comparison yet", async () => {
  await page.goto(`${B}/dashboard`);
  await page.getByRole("button", { name: "Nové porovnání" }).click();
  await page.getByRole("dialog", { name: "Nové porovnání" }).waitFor();
  await page.getByRole("button", { name: "Vytvořit projekt" }).click();
  await page.getByText("Zadejte název projektu.").waitFor();
  await page.getByLabel("Název projektu").fill(createdProjectName);
  await page.getByLabel("Popis").fill("Kabel A\nKabel B");
  await page.getByRole("button", { name: "Vytvořit projekt" }).click();
  // Persisted project (UUID) with a backend, browser draft without one; neither claims results.
  await page.waitForURL(/projects\/(draft-|[0-9a-f-]{36}$)/);
  createdProjectWasPersisted = !page.url().includes("/draft-");
  await page.getByText(/Porovnání zatím nevzniklo\.|Zatím žádný požadavek\./).waitFor();
  await page.goto(`${B}/dashboard`);
  await page.locator("table").getByRole("link", { name: createdProjectName }).waitFor();
});

await t("demo states: empty, loading, error, recovery and reset", async () => {
  const demo = process.env.E2E_EMAIL ? await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "cs-CZ" }) : page;
  await demo.goto(`${B}/dashboard`);
  if (demo !== page) {
    // Exercise browser drafts in the signed-out demo even when CI has a database.
    await demo.route("**/api/projects", (route) => route.request().method() === "POST"
      ? route.fulfill({ status: 503, json: { code: "backend_unavailable" } })
      : route.continue());
    await demo.getByRole("button", { name: "Nové porovnání" }).click();
    await demo.getByLabel("Název projektu").fill(createdProjectName);
    await demo.getByRole("button", { name: "Vytvořit projekt" }).click();
    await demo.waitForURL(/\/projects\/draft-/);
    await demo.goto(`${B}/dashboard`);
    await demo.locator("table").getByRole("link", { name: createdProjectName }).waitFor();
  }
  const pick = async (label) => {
    await demo.getByRole("button", { name: /Uživatelská nabídka/ }).last().click();
    await demo.getByRole("menuitem", { name: "Ukázkový stav" }).press("ArrowRight");
    await demo.getByRole("menuitemradio", { name: label }).click();
    await demo.keyboard.press("Escape");
    await demo.keyboard.press("Escape");
  };
  await pick("Prázdný prostor");
  await demo.getByText("Zatím tu nejsou žádné projekty").waitFor();
  await pick("Načítání");
  await demo.getByRole("status", { name: "Načítám přehled" }).waitFor();
  await pick("Chyba načtení");
  await demo.getByText("Přehled se nepodařilo načíst").waitFor();
  await demo.getByRole("button", { name: "Načíst znovu" }).click();
  await demo.getByText("Poslední projekty").waitFor();
  await demo.getByRole("button", { name: /Uživatelská nabídka/ }).last().click();
  await demo.getByRole("menuitem", { name: "Obnovit ukázková data" }).click();
  if (demo !== page || !createdProjectWasPersisted) {
    await demo.locator("table").getByRole("link", { name: createdProjectName }).waitFor({ state: "detached" });
  }
  if (demo !== page) await demo.close();
  if (createdProjectWasPersisted) {
    await page.reload();
    await page.locator("table").getByRole("link", { name: createdProjectName }).waitFor();
  }
});

await t("keyboard: skip link first, every stop shows a focus indicator", async () => {
  await page.goto(B + P);
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Tab");
  eq((await page.evaluate(() => document.activeElement?.textContent)).trim(), "Přejít na obsah", "skip link");
  const missing = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      const ring = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      return { name: el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 30) || el.tagName, ok: ring || style.boxShadow !== "none" };
    });
    if (info && !info.ok) missing.push(info.name);
  }
  eq(missing.length, 0, `no focus style on: ${[...new Set(missing)].join(", ")}`);
});

await t("every visible control has an accessible name", async () => {
  const bad = await page.evaluate(() =>
    [...document.querySelectorAll("button,a[href],input,[role=tab],[role=checkbox]")]
      .filter((el) => {
        const label = el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent;
        const name = el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("title") || label;
        return !name && el.offsetParent !== null;
      })
      .map((el) => el.outerHTML.slice(0, 80)),
  );
  eq(bad.length, 0, bad.join(" | "));
});

await t("no console errors during the desktop run", async () => {
  const real = errors.filter((error) => !/404/.test(error));
  eq(real.length, 0, [...new Set(real)].join(" | ").slice(0, 300));
});
await ctx.close();

const mobile = await authedContext(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "cs-CZ" });
const m = await mobile.newPage();

await t("mobile: navigation sheet navigates and closes", async () => {
  await m.goto(`${B}/dashboard`);
  await m.getByRole("button", { name: "Otevřít navigaci" }).click();
  await m.getByRole("dialog").getByRole("link", { name: "Projekty" }).click();
  await m.waitForURL("**/projects");
  await m.getByRole("heading", { level: 1, name: "Projekty" }).waitFor();
  await m.waitForTimeout(400);
  eq(await m.getByRole("dialog").count(), 0, "sheet closed");
});

await t("mobile: card opens full-screen evidence, shell inert, review works", async () => {
  await m.goto(B + P);
  await m.waitForLoadState("networkidle");
  await m.getByRole("button", { name: /^Jistič B16\/1/ }).click();
  const panel = m.getByRole("dialog");
  await panel.waitFor();
  await m.waitForTimeout(300);
  eq(Math.round((await panel.boundingBox()).width), 390, "full width");
  eq(await m.evaluate(() => document.getElementById("app-shell").inert), true, "inert");
  await panel.getByRole("button", { name: /^Voltana/ }).click();
  await panel.getByRole("button", { name: "Potvrdit shodu" }).click();
  await panel.getByRole("button", { name: "Vrátit rozhodnutí" }).click();
  await panel.getByRole("button", { name: "Zavřít důkazy" }).click();
  await m.waitForTimeout(300);
  eq(await m.evaluate(() => document.getElementById("app-shell").inert), false, "released");
});

await t("mobile: sort control works", async () => {
  await m.goto(B + P);
  await m.waitForLoadState("networkidle");
  await m.getByRole("combobox", { name: "Řadit podle" }).click();
  await m.getByRole("option", { name: "Nejnižší cena" }).click();
  await m.waitForTimeout(100);
  const first = await m.locator("main ul.divide-y li button").first().innerText();
  ok(first.includes("6,12"), `cheapest first: ${first}`);
});

await t("reduced motion: hero entrance is off, closed panel does not slide", async () => {
  const reduced = await authedContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", locale: "cs-CZ" });
  const r = await reduced.newPage();
  await r.goto(`${B}/`);
  eq(await r.locator(".si-hero-heroCopy").evaluate((el) => getComputedStyle(el).animationName), "none", "hero");
  await r.goto(B + P);
  await r.waitForLoadState("networkidle");
  await r.getByRole("button", { name: /^Kabelmont: 30,20/ }).click();
  await r.getByRole("dialog").waitFor();
  await r.keyboard.press("Escape");
  await r.waitForTimeout(350);
  eq(await r.locator("#evidence-title").isVisible(), false, "closed");
  const translate = await r.locator("aside[role=dialog]").evaluate((el) => getComputedStyle(el).translate);
  ok(translate === "none" || translate.startsWith("0px"), `no slide: ${translate}`);
  await reduced.close();
});

const ROUTES = ["/", "/dashboard", P, `${P}?tab=matching`, `${P}?tab=overview`, `${P}?tab=documents`, `${P}?tab=analysis`, "/projects/new", "/projects", "/suppliers", "/sign-in"];
for (const width of [390, 768, 1024, 1440]) {
  await t(`no horizontal page overflow at ${width}px`, async () => {
    await m.setViewportSize({ width, height: 844 });
    const over = [];
    for (const route of ROUTES) {
      await m.goto(B + route);
      await m.waitForLoadState("networkidle");
      const delta = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (delta > 0) over.push(`${route} +${delta}px`);
    }
    eq(over.length, 0, over.join(", "));
  });
}
await mobile.close();
await browser.close();

for (const result of results) console.log(result.join("  "));
const failed = results.filter((result) => result[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
