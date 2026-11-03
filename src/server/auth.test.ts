import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSession, DEV_WORKSPACE_ID } from "./auth.ts";

const request = (credentials?: string) => new Request("https://example.test/api/documents", {
  headers: credentials ? { authorization: `Basic ${Buffer.from(credentials).toString("base64")}` } : {},
});

test("authentication fails closed and development access is disabled in production", () => {
  assert.equal(resolveSession(request(), {}), null);
  assert.equal(resolveSession(request(), { AUTH_MODE: "dev", NODE_ENV: "production" }), null);
  assert.equal(resolveSession(request(), { AUTH_MODE: "dev", NODE_ENV: "development" })?.workspaceId, DEV_WORKSPACE_ID);
});

test("basic credentials grant only the configured workspace", () => {
  const env = { AUTH_MODE: "basic", AUTH_USERNAME: "buyer", AUTH_PASSWORD: "long-test-password", AUTH_WORKSPACE_ID: DEV_WORKSPACE_ID };
  assert.equal(resolveSession(request(), env), null);
  assert.equal(resolveSession(request("buyer:wrong"), env), null);
  assert.equal(resolveSession(request("buyer:long-test-password"), { ...env, AUTH_WORKSPACE_ID: "invalid" }), null);
  assert.equal(resolveSession(request("buyer:long-test-password"), { ...env, AUTH_WORKSPACE_ID: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" })?.workspaceId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.deepEqual(resolveSession(request("buyer:long-test-password"), env), { userId: "buyer", workspaceId: DEV_WORKSPACE_ID });
});
