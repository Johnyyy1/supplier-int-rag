// Authenticated browser contexts for the e2e scripts. Session mode (default): set E2E_EMAIL and
// E2E_PASSWORD for a workspace member; the script signs in once and reuses the cookies.
// Basic mode for preview deployments: set E2E_AUTH_USERNAME and E2E_AUTH_PASSWORD instead.
const base = process.env.E2E_BASE ?? "http://localhost:3123";
let state;

export async function authedContext(browser, options = {}) {
  if (process.env.E2E_AUTH_USERNAME) return browser.newContext({ ...options, httpCredentials: { username: process.env.E2E_AUTH_USERNAME, password: process.env.E2E_AUTH_PASSWORD ?? "" } });
  if (!process.env.E2E_EMAIL) return browser.newContext(options);
  if (!state) {
    const context = await browser.newContext();
    const response = await context.request.post(`${base}/api/auth/sign-in/email`, { headers: { origin: base }, data: { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD ?? "" } });
    if (!response.ok()) throw new Error(`e2e sign-in failed: ${response.status()} ${await response.text()}`);
    state = await context.storageState();
    await context.close();
  }
  return browser.newContext({ ...options, storageState: state });
}
