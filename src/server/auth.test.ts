import assert from "node:assert/strict";
import { test } from "node:test";
import { authMode, can, resolveBasic, DEV_WORKSPACE_ID } from "./auth.ts";
import { limitFor } from "./rate-limit.ts";

const request = (credentials?: string) => new Request("https://example.test/api/documents", {
  headers: credentials ? { authorization: `Basic ${Buffer.from(credentials).toString("base64")}` } : {},
});

test("session sign-in is the default; shared-credential modes are refused where they must not run", () => {
  assert.equal(authMode({}), "session");
  assert.equal(authMode({ AUTH_MODE: "something" }), "session");
  assert.equal(authMode({ AUTH_MODE: "dev", NODE_ENV: "development" }), "dev");
  assert.throws(() => authMode({ AUTH_MODE: "dev", NODE_ENV: "production" }), /only allowed in local/);
  assert.throws(() => authMode({ AUTH_MODE: "dev", APP_ENV: "preview" }), /only allowed in local/);
  // A production build is production unless APP_ENV says otherwise; Basic Auth never authorizes production.
  assert.throws(() => authMode({ AUTH_MODE: "basic", NODE_ENV: "production" }), /not allowed/);
  assert.throws(() => authMode({ AUTH_MODE: "basic", APP_ENV: "production" }), /not allowed/);
  assert.equal(authMode({ AUTH_MODE: "basic", NODE_ENV: "production", APP_ENV: "preview" }), "basic");
});

test("basic credentials grant only the configured workspace", () => {
  const env = { AUTH_MODE: "basic", AUTH_USERNAME: "buyer", AUTH_PASSWORD: "long-test-password", AUTH_WORKSPACE_ID: DEV_WORKSPACE_ID };
  assert.equal(resolveBasic(request(), env), null);
  assert.equal(resolveBasic(request("buyer:wrong"), env), null);
  assert.equal(resolveBasic(request("buyer:long-test-password"), { ...env, AUTH_PASSWORD: "short" }), null);
  assert.equal(resolveBasic(request("buyer:long-test-password"), { ...env, AUTH_WORKSPACE_ID: "invalid" }), null);
  assert.equal(resolveBasic(request("buyer:long-test-password"), { ...env, AUTH_WORKSPACE_ID: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" })?.workspaceId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.deepEqual(resolveBasic(request("buyer:long-test-password"), env), { userId: "buyer", workspaceId: DEV_WORKSPACE_ID, role: "owner" });
});

test("roles: viewers read, analysts also write, admins and owners also manage members", () => {
  assert.deepEqual((["viewer", "analyst", "admin", "owner"] as const).map((r) => [can(r, "read"), can(r, "write"), can(r, "admin")]),
    [[true, false, false], [true, true, false], [true, true, true], [true, true, true]]);
});

test("rate limits are configurable and fall back to defaults on invalid input", () => {
  assert.deepEqual(limitFor("copilot", {}), [20, 300]);
  assert.deepEqual(limitFor("copilot", { RATE_LIMIT_COPILOT: "5/60" }), [5, 60]);
  assert.deepEqual(limitFor("copilot", { RATE_LIMIT_COPILOT: "0/60" }), [20, 300]);
  assert.deepEqual(limitFor("upload", { RATE_LIMIT_UPLOAD: "lots" }), [30, 600]);
});
