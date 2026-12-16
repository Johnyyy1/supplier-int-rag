// Identity flows through Better Auth's real HTTP handler and PostgreSQL: operator
// bootstrap, sign-in, invitation-only sign-up, roles, immediate revocation,
// sign-out, expiry, CSRF origin checks, sign-in rate limits and operator-assisted
// password reset. Set TEST_DATABASE_URL to a disposable, migrated database.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { sql } from "drizzle-orm";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
if (url) process.env.DATABASE_URL = url;
if (url) await (await import("./db/disposable.ts")).assertDisposable(url);
Object.assign(process.env, { APP_URL: "http://localhost:3000", AUTH_MODE: "session", AUTH_SIGNUP: "", AUTH_RATE_LIMIT: "" });

const { getDb, closeDb } = await import("./db/client.ts");
const { getAuth } = await import("./identity.ts");
const { resolveSession, membershipRole } = await import("./auth.ts");
const { createWorkspaceWithOwner, resetPassword } = await import("./identity-admin.ts");

const BASE = "http://localhost:3000";
const OWNER = { email: "owner@pilot.example", password: "owner-password-123" };
let workspaceId: string;
let ip = 0;

/** One HTTP call into Better Auth, as a browser on the app's origin would make it. */
async function call(path: string, body: unknown, cookie = "", headers: Record<string, string> = {}) {
  const response = await getAuth().handler(new Request(`${BASE}/api/auth${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie, "x-forwarded-for": `198.51.100.${++ip % 250}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  const cookies = response.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
  return { status: response.status, json: await response.json().catch(() => null), cookie: cookies.join("; ") || cookie };
}
const signIn = (email: string, password: string, headers: Record<string, string> = {}) => call("/sign-in/email", { email, password }, "", headers);
const session = (cookie: string) => resolveSession(new Request(`${BASE}/api/documents`, { headers: { cookie } }), process.env);

before(async () => {
  if (skip) return;
  await getDb().execute(sql`truncate workspaces, auth_users, auth_rate_limits cascade`);
  ({ workspaceId } = await createWorkspaceWithOwner({ name: "Pilot s.r.o.", email: OWNER.email, ownerName: "Owner", password: OWNER.password }));
});

after(async () => {
  if (skip) return;
  await closeDb();
});

test("the operator-created owner signs in and gets the workspace with the owner role", { skip }, async () => {
  const wrong = await signIn(OWNER.email, "not-the-password");
  assert.equal(wrong.status, 401);
  const ok = await signIn(OWNER.email, OWNER.password);
  assert.equal(ok.status, 200);
  assert.match(ok.cookie, /si\.session_token=/);
  assert.deepEqual(await session(ok.cookie), { session: { workspaceId, userId: ok.json.user.id, role: "owner" } });
  assert.deepEqual(await session(""), { error: "unauthenticated" });
  assert.deepEqual(await session("si.session_token=forged.value"), { error: "unauthenticated" });
});

test("sign-up needs a pending invitation; invited users join with the invited role", { skip }, async () => {
  const stranger = await call("/sign-up/email", { email: "stranger@elsewhere.example", password: "stranger-password-1", name: "Stranger" });
  assert.equal(stranger.status, 403, "no open registration");

  const owner = await signIn(OWNER.email, OWNER.password);
  const invite = await call("/organization/invite-member", { email: "analyst@pilot.example", role: "analyst", organizationId: workspaceId }, owner.cookie);
  assert.equal(invite.status, 200);
  const joined = await call("/sign-up/email", { email: "analyst@pilot.example", password: "analyst-password-1", name: "Analyst" });
  assert.equal(joined.status, 200);
  assert.deepEqual(await session(joined.cookie), { error: "no_workspace" }, "no access before accepting");
  const accepted = await call("/organization/accept-invitation", { invitationId: invite.json.id }, joined.cookie);
  assert.equal(accepted.status, 200);
  const result = await session(joined.cookie);
  assert.ok("session" in result && result.session.role === "analyst" && result.session.workspaceId === workspaceId);
  // Only the invited email can accept.
  const replay = await call("/organization/accept-invitation", { invitationId: invite.json.id }, owner.cookie);
  assert.notEqual(replay.status, 200);
});

test("only admins and owners manage members, and admins cannot create owners", { skip }, async () => {
  const analyst = await signIn("analyst@pilot.example", "analyst-password-1");
  const denied = await call("/organization/invite-member", { email: "x@pilot.example", role: "viewer", organizationId: workspaceId }, analyst.cookie);
  assert.equal(denied.status, 403);

  const owner = await signIn(OWNER.email, OWNER.password);
  const invite = await call("/organization/invite-member", { email: "admin@pilot.example", role: "admin", organizationId: workspaceId }, owner.cookie);
  const admin = await call("/sign-up/email", { email: "admin@pilot.example", password: "admin-password-123", name: "Admin" });
  await call("/organization/accept-invitation", { invitationId: invite.json.id }, admin.cookie);
  const escalate = await call("/organization/invite-member", { email: "boss@pilot.example", role: "owner", organizationId: workspaceId }, admin.cookie);
  assert.equal(escalate.status, 403, "an admin cannot invite an owner");
  const viewer = await call("/organization/invite-member", { email: "viewer@pilot.example", role: "viewer", organizationId: workspaceId }, admin.cookie);
  assert.equal(viewer.status, 200, "an admin can invite lower roles");
  const bogus = await call("/organization/invite-member", { email: "y@pilot.example", role: "superuser", organizationId: workspaceId }, owner.cookie);
  assert.equal(bogus.status, 400, "unknown roles are refused");
});

test("removing a member revokes access on the next request, existing session included", { skip }, async () => {
  const analyst = await signIn("analyst@pilot.example", "analyst-password-1");
  const before = await session(analyst.cookie);
  assert.ok("session" in before);
  const owner = await signIn(OWNER.email, OWNER.password);
  const removed = await call("/organization/remove-member", { memberIdOrEmail: "analyst@pilot.example", organizationId: workspaceId }, owner.cookie);
  assert.equal(removed.status, 200);
  assert.deepEqual(await session(analyst.cookie), { error: "no_workspace" });
  assert.equal(await membershipRole(before.session.userId, workspaceId), null);
});

test("sign-out and expiry end a session", { skip }, async () => {
  const owner = await signIn(OWNER.email, OWNER.password);
  assert.ok("session" in (await session(owner.cookie)));
  await call("/sign-out", {}, owner.cookie);
  assert.deepEqual(await session(owner.cookie), { error: "unauthenticated" });

  const again = await signIn(OWNER.email, OWNER.password);
  await getDb().execute(sql`update auth_sessions set expires_at = now() - interval '1 minute'`);
  assert.deepEqual(await session(again.cookie), { error: "unauthenticated" });
});

test("cross-origin sign-in is refused", { skip }, async () => {
  const response = await signIn(OWNER.email, OWNER.password, { origin: "https://evil.example" });
  assert.equal(response.status, 403);
});

test("repeated sign-in attempts from one address are rate limited", { skip }, async () => {
  const headers = { "x-forwarded-for": "203.0.113.7" };
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await signIn(OWNER.email, `wrong-password-${i}`, headers)).status);
  assert.deepEqual(statuses.slice(0, 5), [401, 401, 401, 401, 401]);
  assert.equal(statuses[6], 429);
  // Another address is not affected.
  assert.equal((await signIn(OWNER.email, OWNER.password, { "x-forwarded-for": "203.0.113.8" })).status, 200);
});

test("operator password reset replaces the password and revokes every session", { skip }, async () => {
  const owner = await signIn(OWNER.email, OWNER.password);
  assert.ok("session" in (await session(owner.cookie)));
  await resetPassword(OWNER.email, "new-owner-password-456");
  assert.deepEqual(await session(owner.cookie), { error: "unauthenticated" });
  assert.equal((await signIn(OWNER.email, OWNER.password)).status, 401);
  assert.equal((await signIn(OWNER.email, "new-owner-password-456")).status, 200);
});

test("passwords are stored as scrypt hashes, never in plain text", { skip }, async () => {
  const [account] = await getDb().execute<{ password: string }>(sql`select password from auth_accounts a join auth_users u on u.id = a.user_id where u.email = ${OWNER.email}`);
  assert.ok(!account.password.includes("new-owner-password-456"));
  assert.match(account.password, /^[0-9a-f]+:[0-9a-f]+$/, "scrypt salt:hash");
});
