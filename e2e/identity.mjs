// Session sign-in, invitation and revocation through the real UI. Needs a server in session mode
// and an owner account (E2E_EMAIL / E2E_PASSWORD, created with src/server/identity-admin.ts).
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.E2E_BASE ?? "http://localhost:3123";
const owner = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
assert.ok(owner.email && owner.password, "E2E_EMAIL and E2E_PASSWORD are required");
const invitee = { email: `analyst-${Date.now()}@example.test`, password: "invitee-password-not-secret" };
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
const watch = (page) => page.on("pageerror", (e) => errors.push(e.message));

try {
  const ownerContext = await browser.newContext({ locale: "cs-CZ" });
  const page = await ownerContext.newPage();
  watch(page);

  // App routes send visitors without a session to sign-in and come back afterwards.
  await page.goto(`${base}/dashboard`);
  await page.waitForURL(/\/sign-in\?next=%2Fdashboard/);
  await page.waitForLoadState("networkidle"); // hydrated, so the form submits through fetch
  await page.getByLabel("E-mail").fill(owner.email);
  await page.getByLabel("Heslo").fill("wrong-password-123");
  await page.getByRole("button", { name: "Přihlásit se" }).click();
  await page.getByRole("alert").filter({ hasText: "Nesprávný e-mail nebo heslo." }).waitFor();
  await page.getByLabel("Heslo").fill(owner.password);
  await page.getByRole("button", { name: "Přihlásit se" }).click();
  await page.waitForURL(`${base}/dashboard`);
  assert.equal((await page.request.get(`${base}/api/documents`)).status(), 200, "owner reads workspace data");

  // The owner invites an analyst and shares the link.
  await page.goto(`${base}/settings`);
  await page.getByRole("heading", { name: /Členové prostoru/ }).waitFor();
  await page.getByLabel("E-mail").fill(invitee.email);
  await page.getByRole("button", { name: "Vytvořit pozvánku" }).click();
  const link = await page.getByLabel("Odkaz pozvánky").inputValue();
  assert.match(link, /\/invite\/[0-9a-f-]{36}$/);

  // The invitee creates the account from the link and lands in the workspace.
  const inviteeContext = await browser.newContext({ locale: "cs-CZ" });
  const invited = await inviteeContext.newPage();
  watch(invited);
  await invited.goto(link);
  await invited.waitForLoadState("networkidle");
  await invited.getByLabel("Jméno").fill("Analytička E2E");
  await invited.getByLabel("E-mail z pozvánky").fill(invitee.email);
  await invited.getByLabel("Heslo").fill(invitee.password);
  await invited.getByRole("button", { name: "Přijmout pozvánku" }).click();
  await invited.waitForURL(`${base}/dashboard`);
  assert.equal((await invited.request.get(`${base}/api/documents`)).status(), 200, "member reads workspace data");

  // Removal revokes access on the next request, without waiting for the session to expire.
  await page.reload();
  await page.getByRole("heading", { name: /Členové prostoru/ }).waitFor();
  await page.getByRole("listitem").filter({ hasText: invitee.email }).getByRole("button", { name: "Odebrat" }).click();
  await page.getByRole("listitem").filter({ hasText: invitee.email }).waitFor({ state: "detached" });
  assert.equal((await invited.request.get(`${base}/api/documents`)).status(), 403, "removed member loses access");

  // Sign-out ends the owner's session.
  await page.getByRole("button", { name: "Odhlásit se" }).click();
  await page.waitForURL(/\/sign-in/);
  assert.equal((await page.request.get(`${base}/api/documents`)).status(), 401, "signed-out session is gone");

  assert.deepEqual(errors, [], "no page errors");
  console.log("identity e2e: ok");
} finally {
  await browser.close();
}
