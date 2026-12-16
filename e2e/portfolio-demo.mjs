// Record a short, authentic demo of the real application on a disposable seeded database.
// No paid calls: run the application with AI_COPILOT_PROVIDER=scripted.
import assert from "node:assert/strict";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { authedContext } from "./auth.mjs";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const url = new URL(base);
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname), "Local demo only");
assert.equal(process.env.AI_COPILOT_PROVIDER, "scripted", "Demo must use the no-model planner");
const seed = JSON.parse(process.env.E2E_SEED ?? "null");
assert.ok(seed?.requestId, "E2E_SEED is required (seed-copilot.ts on a marked disposable database)");
const output = path.resolve(process.env.E2E_DEMO_DIR ?? "demo-artifacts");
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
const context = await authedContext(browser, {
  viewport: { width: 1440, height: 900 },
  locale: "cs-CZ",
  recordVideo: { dir: output, size: { width: 1440, height: 900 } },
});
const page = await context.newPage();
const video = page.video();
const shot = async (name) => page.screenshot({ path: path.join(output, name + ".png") });
const pause = async (ms = 2500) => page.waitForTimeout(ms);
const answers = () => page.getByRole("article", { name: "Odpověď Copilota" });
const ask = async (question) => {
  const count = await answers().count();
  const input = page.getByLabel("Otázka pro Copilota");
  await input.fill(question);
  await pause(900);
  await input.press("Enter");
  const answer = answers().nth(count);
  await answer.waitFor({ timeout: 30_000 });
  await answer.scrollIntoViewIfNeeded();
  return answer;
};

try {
  await page.goto(`${base}/procurement/${seed.requestId}`);
  const open = page.getByRole("link", { name: "Zeptat se Copilota" });
  await open.waitFor();
  await pause();
  await shot("01-procurement");

  await open.click();
  await page.waitForURL(/\/copilot\?c=/);
  await page.getByText("Skriptovaný plánovač bez jazykového modelu").waitFor();
  await pause(1800);
  await shot("02-copilot");

  const suggested = page.getByRole("button", { name: "Který dodavatel má nejnižší ověřenou celkovou cenu?" });
  await suggested.click();
  const first = answers().first();
  await first.waitFor({ timeout: 30_000 });
  await first.getByRole("table").waitFor();
  assert.match(await first.innerText(), /7\s850,00/);
  await first.scrollIntoViewIfNeeded();
  await pause(3500);
  await shot("03-supplier-comparison");

  const optimized = await ask("Jaká je nejlevnější kombinace dodavatelů?");
  assert.match(await optimized.innerText(), /7\s750,00/);
  await pause(3800);
  await shot("04-optimized-allocation");

  const terms = await ask("Jaké jsou dodací podmínky?");
  const citation = terms.locator("details").filter({ has: page.locator("summary", { hasText: /^\[\d+\]/ }) }).first();
  await citation.locator("summary").click();
  await citation.locator("pre").waitFor();
  await citation.scrollIntoViewIfNeeded();
  await pause(4000);
  await shot("05-source-evidence");
} finally {
  await context.close();
  await browser.close();
}
assert.ok(video, "Video recording was not available");
const recorded = await video.path();
await rename(recorded, path.join(output, "supplier-intelligence-demo.webm"));
console.log("Demo recorded with synthetic data and the deterministic planner");
