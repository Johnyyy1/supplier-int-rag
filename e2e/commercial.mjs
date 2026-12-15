// Run after seed-procurement.ts using the returned documentId.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const id = process.env.E2E_DOCUMENT;
assert.ok(id);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    locale: "cs-CZ",
    httpCredentials: {
      username: process.env.E2E_AUTH_USERNAME,
      password: process.env.E2E_AUTH_PASSWORD,
    },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(
    (process.env.E2E_BASE ?? "http://localhost:3123") + "/documents/" + id,
  );
  const section = page.getByRole("region", { name: /Obchodní podmínky/ });
  const press = async (name) =>
    section.getByRole("button", { name, exact: true }).press("Enter");
  const status = async (name) =>
    section.getByText(name, { exact: true }).waitFor();
  await section.getByText(/Pozor!/).waitFor();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await press("Opravit");
    const first = section.getByLabel("Pravidlo");
    await first.waitFor();
    await page.waitForFunction(() => document.activeElement?.name === "kind");
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() => document.activeElement.name),
      "days",
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    assert.ok(
      await section
        .locator("input,textarea,select")
        .evaluateAll((nodes) =>
          nodes.every(
            (n) =>
              n.labels.length && n.getBoundingClientRect().right <= innerWidth,
          ),
        ),
    );
    if (process.env.AXE_SCRIPT) {
      await page.addScriptTag({ path: process.env.AXE_SCRIPT });
      const issues = await page.evaluate(async () =>
        (await window.axe.run("#commercial")).violations.map((v) => [
          v.id,
          v.nodes.map((n) => n.target),
        ]),
      );
      assert.deepEqual(issues, []);
    }
    await page.keyboard.press("Escape");
    await first.waitFor({ state: "hidden" });
  }
  await press("Opravit");
  await section.getByLabel("Počet dní").fill("21");
  await section.getByLabel("Důvod opravy").fill("Kontrola A2");
  await press("Uložit opravu");
  await status("Opraveno");
  await section
    .getByText(/21 dní/)
    .first()
    .waitFor();
  await press("Znovu otevřít");
  await status("Ke kontrole");
  await press("Zamítnout");
  await section.getByLabel("Důvod zamítnutí").fill("Neplatí pro projekt");
  await press("Potvrdit zamítnutí");
  await status("Zamítnuto");
  await press("Znovu otevřít");
  await status("Ke kontrole");
  await press("Schválit");
  await status("Schváleno");
  await section.getByText("Historie (5)").press("Enter");
  await section.getByText(/Kontrola A2/).waitFor();
  assert.deepEqual(errors, []);
  console.log("Commercial review passed at 1440 and 390 px");
} finally {
  await browser.close();
}
