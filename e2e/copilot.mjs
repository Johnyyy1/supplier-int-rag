// Procurement Copilot in a real browser against a seeded DISPOSABLE database
// (e2e/seed-copilot.ts) and a server started with AI_COPILOT_PROVIDER=scripted
// (deterministic planner, no language model). Checks: opening from a request,
// suggested and typed questions, verified amounts and tables, citation preview,
// follow-up resolution, cancellation, persisted history, mobile layout,
// keyboard use and API-level authorization.
// Env: E2E_BASE, E2E_SEED (JSON printed by the seed), E2E_SCREENSHOTS (optional dir).
import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { authedContext } from "./auth.mjs";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const seed = JSON.parse(process.env.E2E_SEED ?? "null");
if (!seed?.requestId) throw new Error("E2E_SEED is required");
const shots = process.env.E2E_SCREENSHOTS;
const browser = await chromium.launch({ channel: "chrome" });
const context = await authedContext(browser, { viewport: { width: 1440, height: 1000 }, locale: "cs-CZ" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
// The cancellation step aborts a request on purpose.
page.on("console", (m) => m.type() === "error" && !/ERR_ABORTED|aborted/i.test(m.text()) && errors.push(m.text()));
const shot = (name, p = page) => shots && p.screenshot({ path: path.join(shots, `copilot-${name}.png`), fullPage: false });
const step = async (name, fn) => { process.stdout.write(`… ${name}\n`); await fn(); };
const answers = () => page.getByRole("article", { name: "Odpověď Copilota" });
const ask = async (question) => {
  const before = await answers().count();
  const box = page.getByLabel("Otázka pro Copilota");
  await box.fill(question);
  await box.press("Enter");
  await answers().nth(before).waitFor({ timeout: 30_000 });
  return answers().nth(before);
};

try {
  let conversationUrl;
  await step("open the Copilot from a procurement request, with its context", async () => {
    await page.goto(`${base}/procurement/${seed.requestId}`);
    await page.getByRole("link", { name: "Zeptat se Copilota" }).click();
    await page.waitForURL(/\/copilot\?c=/);
    conversationUrl = page.url();
    const chips = page.getByLabel("Kontext konverzace");
    await chips.getByText(/Projekt: Rozvaděč RH1/).waitFor();
    await chips.getByText(/Požadavek: .* · porovnání/).waitFor();
    await page.getByText("Skriptovaný plánovač bez jazykového modelu").waitFor();
    await shot("01-empty");
  });

  await step("a suggested question returns the engine's totals as a table", async () => {
    await page.getByRole("button", { name: "Který dodavatel má nejnižší ověřenou celkovou cenu?" }).click();
    const answer = answers().first();
    await answer.waitFor({ timeout: 30_000 });
    const table = answer.getByRole("table");
    await table.getByRole("rowheader").first().waitFor();
    assert.match(await table.innerText(), /ELMAT[\s\S]*7\s850,00/, "ELMAT complete total 7 850,00 CZK from the stored comparison");
    assert.match(await answer.innerText(), /Hodnoty z výpočtů aplikace: \d+/);
    await page.getByRole("heading", { level: 1, name: "Který dodavatel má nejnižší ověřenou celkovou cenu?" }).waitFor();
    await shot("02-suppliers");
  });

  await step("typed question with the keyboard: cheapest combination", async () => {
    await page.getByLabel("Otázka pro Copilota").focus();
    const answer = await ask("Jaká je nejlevnější kombinace dodavatelů?");
    assert.match(await answer.innerText(), /7\s750,00/, "optimal split total 7 750,00 CZK");
  });

  await step("a follow-up names a supplier from the shown table, or asks", async () => {
    const answer = await ask("Vyřaď druhého dodavatele");
    const text = await answer.innerText();
    assert.ok(/Předpoklady|Potřebuji upřesnění/.test(text), "the resolved reference is stated as an assumption, or the Copilot asks");
  });

  await step("commercial terms cite their source; the preview loads live", async () => {
    const answer = await ask("Jaké jsou dodací podmínky?");
    const citation = answer.locator("details").filter({ has: page.locator("summary", { hasText: /^\[\d+\]/ }) }).first();
    await citation.locator("summary").click();
    await citation.locator("pre").waitFor();
    assert.ok((await citation.locator("pre").innerText()).length > 0);
    await shot("03-terms");
  });

  await step("cancelling a running answer", async () => {
    // Hold the request so the stop button is reachable even with the instant scripted planner.
    await page.route("**/messages", (route) => new Promise((resolve) => setTimeout(() => resolve(route.continue().catch(() => {})), 2000)));
    const box = page.getByLabel("Otázka pro Copilota");
    await box.fill("Co chybí k úplnému porovnání?");
    await box.press("Enter");
    await page.getByRole("button", { name: "Zastavit odpověď" }).click();
    await page.getByText("Zrušeno").last().waitFor();
    await page.unroute("**/messages");
    assert.equal(await page.getByLabel("Otázka pro Copilota").isEnabled(), true);
  });

  await step("history persists and is listed under the first question", async () => {
    await page.goto(conversationUrl);
    const current = page.getByRole("navigation", { name: "Historie konverzací" }).locator("a[aria-current=page]");
    assert.match(await current.innerText(), /^Který dodavatel má nejnižší ověřenou celkovou cenu\?/);
    await answers().nth(3).waitFor(); // four answered turns (the cancelled one was never sent)
    await shot("06-history");
    await page.getByRole("link", { name: "Nová", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("c") && url.href !== conversationUrl);
    await page.getByRole("heading", { level: 1, name: "Nová konverzace" }).waitFor();
    await page.goBack();
    await page.waitForURL(conversationUrl);
  });

  await step("every button has an accessible name", async () => {
    const unnamed = await page.evaluate(() => [...document.querySelectorAll("button")].filter((b) => !b.textContent.trim() && !b.getAttribute("aria-label")).length);
    assert.equal(unnamed, 0);
  });

  await step("mobile 390 px: no horizontal overflow, conversations in a sheet", async () => {
    const mobile = await authedContext(browser, { viewport: { width: 390, height: 844 }, locale: "cs-CZ", hasTouch: true });
    const p = await mobile.newPage();
    await p.goto(conversationUrl);
    await p.getByRole("article", { name: "Odpověď Copilota" }).first().waitFor();
    const overflow = await p.evaluate(() => [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1 && !el.closest(".overflow-x-auto, [data-radix-scroll-area-viewport]")).map((el) => el.tagName + "." + el.className).slice(0, 5));
    assert.deepEqual(overflow, [], "nothing overflows the viewport except scrollable tables");
    await shot("04-mobile", p);
    await p.getByRole("button", { name: "Zobrazit konverzace" }).click();
    await p.getByRole("dialog").getByRole("navigation", { name: "Historie konverzací" }).waitFor();
    await shot("05-mobile-sheet", p);
    await mobile.close();
  });

  await step("API: isolation, authentication, origin and input limits", async () => {
    const api = context.request;
    const json = { "content-type": "application/json", origin: base };
    const id = new URL(conversationUrl).searchParams.get("c");
    assert.equal((await api.post(`${base}/api/copilot/conversations`, { headers: json, data: { comparisonId: seed.foreignComparisonId } })).status(), 404, "foreign comparison");
    assert.equal((await api.post(`${base}/api/copilot/conversations`, { headers: json, data: { workspaceId: "00000000-0000-4000-8000-0000000000f2" } })).status(), 400, "client-supplied tenancy");
    assert.equal((await api.get(`${base}/api/copilot/conversations/00000000-0000-4000-8000-0000000000aa`)).status(), 404, "unknown conversation");
    assert.equal((await api.post(`${base}/api/copilot/conversations/${id}/messages`, { headers: json, data: { question: "x".repeat(2001) } })).status(), 400, "oversized question");
    assert.equal((await api.post(`${base}/api/copilot/conversations/${id}/messages`, { headers: { ...json, origin: "https://evil.example" }, data: { question: "Ahoj" } })).status(), 403, "cross-origin");
    assert.equal((await api.post(`${base}/api/copilot/conversations/${id}/citation`, { headers: json, data: { source: { kind: "passage", versionId: seed.foreignComparisonId, id: seed.foreignComparisonId } } })).status(), 404, "foreign citation");
    const anonymous = await browser.newContext();
    assert.equal((await anonymous.request.get(`${base}/api/copilot/conversations/${id}`)).status(), 401, "unauthenticated");
    await anonymous.close();
  });

  // M4 regression: reviewing a document with a second version was refused with 409.
  await step("a document's second version can be reviewed in the browser", async () => {
    await page.goto(`${base}/documents/${seed.revisedDocumentId}`);
    await page.getByRole("heading", { name: "Kontrola extrakce" }).waitFor();
    // The seeded records are approved; show them. Retry until hydration makes the toggle react.
    const shown = page.getByRole("button", { name: "Jen neschválené" });
    for (let i = 0; i < 20 && !(await shown.count()); i++) {
      await page.getByRole("button", { name: "Zobrazit i schválené" }).click();
      await page.waitForTimeout(250);
    }
    await page.getByRole("button", { name: /^Zkontrolovat\s*: Údaje nabídky$/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Upravit\s*Dodací podmínky$/ }).click();
    await dialog.getByLabel(/Nová hodnota: dodací podmínky/).fill("Doprava zdarma (kontrola e2e)");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/documents/${seed.revisedDocumentId}/review`));
    await dialog.getByRole("button", { name: "Uložit opravu" }).click();
    assert.equal((await saved).status(), 200, "review of version 2 accepted");
    await page.getByText("Kontrola uložena").waitFor();
  });

  assert.deepEqual(errors, [], "no page or console errors");
  console.log("copilot e2e: ok");
} finally {
  await browser.close();
}
