// Run against a production server: E2E_BASE=http://localhost:3134 node e2e/sidebar.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(process.env.E2E_AUTH_USERNAME ? { httpCredentials: { username: process.env.E2E_AUTH_USERNAME, password: process.env.E2E_AUTH_PASSWORD ?? "" } } : {}) });
// next dev draws its indicator bottom-left, over the account button; hide it so the test also runs against `next dev`.
await context.addInitScript(() => addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: 'nextjs-portal{display:none!important}' }))));
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const base = process.env.E2E_BASE ?? 'http://localhost:3134';
const sidebar = page.locator('#desktop-sidebar:visible');
try {
  await page.goto(base + '/dashboard');
  await sidebar.getByRole('link', { name: 'Přehled', exact: true }).waitFor();
  assert.equal(await sidebar.locator('.project-branch').count(), 3);
  await sidebar.getByRole('button', { name: 'Skrýt projekty' }).click();
  assert.equal(await sidebar.locator('.sidebar-projects').getAttribute('inert'), '');
  await sidebar.getByRole('button', { name: 'Zobrazit projekty' }).press('Enter');
  await sidebar.getByRole('link', { name: 'LED osvětlení haly Ostrava' }).click();
  await page.waitForURL('**/projects/led-osvetleni-hala');
  assert.equal(await sidebar.locator('.project-branch[aria-current=page]').count(), 1);
  await sidebar.getByRole('button', { name: 'Přidat projekt' }).click();
  await page.getByRole('dialog', { name: 'Nové porovnání' }).waitFor();
  await page.keyboard.press('Escape');
  await sidebar.getByRole('button', { name: 'Sbalit postranní panel' }).click();
  await page.waitForFunction(() => document.querySelector('#desktop-sidebar').clientWidth === 64);
  await page.reload();
  await sidebar.locator('[aria-label="Rozbalit postranní panel"]').waitFor();
  assert.equal(await sidebar.getAttribute('data-collapsed'), 'true');
  await sidebar.getByRole('link', { name: 'Dokumenty', exact: true }).hover();
  await page.getByRole('tooltip', { name: 'Dokumenty', exact: true }).waitFor();
  await sidebar.locator('.sidebar-account').click();
  await page.getByRole('menuitem', { name: /Přepnout světlý/ }).click();
  assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), true);
  await sidebar.getByRole('button', { name: 'Rozbalit postranní panel' }).click();
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: overflow`);
    if (width < 1024) {
      await page.getByRole('button', { name: 'Otevřít navigaci' }).click();
      const drawer = page.getByRole('dialog');
      await drawer.waitFor();
      await drawer.getByRole('link', { name: 'Projekty', exact: true }).click();
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Otevřít navigaci' }).click();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert.equal(await page.getByRole('button', { name: 'Otevřít navigaci' }).evaluate(el => el === document.activeElement), true);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await sidebar.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  assert.deepEqual(errors, []);
  console.log('PASS sidebar: hierarchy, project routes, existing dialog, persisted collapse, tooltip, dark mode, four viewports, mobile dismissal/focus, reduced motion, no browser errors');
} finally { await browser.close(); }
