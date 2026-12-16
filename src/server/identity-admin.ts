// Operator CLI for pilot onboarding and account recovery (docs/pilot-onboarding.md).
// Runs with database access on the operator's machine or a one-off container, never
// through the web app. Passwords are read from an environment variable or generated
// and printed once; they are never logged elsewhere.
//
//   node src/server/identity-admin.ts create-workspace --name "Acme s.r.o." --email owner@acme.example --owner-name "Jana Nováková" [--workspace-id <uuid>] [--password-env VAR]
//   node src/server/identity-admin.ts reset-password --email user@acme.example [--password-env VAR]
//
// --workspace-id adopts an existing workspace (data uploaded before M5.1) instead of creating one.
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { and, eq } from "drizzle-orm";
import { closeDb, controlPlaneDb, schema } from "./db/client.ts";
import { getAuth, signupGate } from "./identity.ts";

const generated = () => randomBytes(18).toString("base64url");

export async function createWorkspaceWithOwner(input: { name: string; email: string; ownerName: string; password: string; workspaceId?: string }) {
  const ctx = await getAuth().$context;
  const email = input.email.trim().toLowerCase();
  if (input.password.length < 12) throw new Error("Password must have at least 12 characters");
  const db = controlPlaneDb();
  let user = (await ctx.internalAdapter.findUserByEmail(email))?.user;
  if (!user) {
    signupGate.bypass = true; // the operator creates the first owner; everyone else needs an invitation
    try {
      user = await ctx.internalAdapter.createUser({ email, name: input.ownerName, emailVerified: false }, { method: "email-password" });
    } finally {
      signupGate.bypass = false;
    }
    await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await ctx.password.hash(input.password) });
  }
  const workspaceId = input.workspaceId?.toLowerCase();
  const [workspace] = workspaceId
    ? await db.insert(schema.workspaces).values({ id: workspaceId, name: input.name, slug: workspaceId }).onConflictDoUpdate({ target: schema.workspaces.id, set: { name: input.name } }).returning()
    : await db.insert(schema.workspaces).values({ name: input.name }).returning();
  await db.insert(schema.workspaceMembers).values({ workspaceId: workspace.id, userId: user.id, role: "owner" })
    .onConflictDoUpdate({ target: [schema.workspaceMembers.workspaceId, schema.workspaceMembers.userId], set: { role: "owner" } });
  return { workspaceId: workspace.id, userId: user.id };
}

/** Operator-assisted recovery while no email provider is configured: new password, every session revoked. */
export async function resetPassword(emailInput: string, password: string) {
  const ctx = await getAuth().$context;
  const found = await ctx.internalAdapter.findUserByEmail(emailInput.trim().toLowerCase());
  if (!found) throw new Error("No such user");
  if (password.length < 12) throw new Error("Password must have at least 12 characters");
  const [credential] = await controlPlaneDb().select({ id: schema.authAccounts.id }).from(schema.authAccounts)
    .where(and(eq(schema.authAccounts.userId, found.user.id), eq(schema.authAccounts.providerId, "credential")));
  const hash = await ctx.password.hash(password);
  if (credential) await ctx.internalAdapter.updatePassword(found.user.id, hash);
  else await ctx.internalAdapter.linkAccount({ userId: found.user.id, providerId: "credential", accountId: found.user.id, password: hash });
  await ctx.internalAdapter.deleteUserSessions(found.user.id);
  return { userId: found.user.id };
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { name: { type: "string" }, email: { type: "string" }, "owner-name": { type: "string" }, "workspace-id": { type: "string" }, "password-env": { type: "string" } },
  });
  const fromEnv = values["password-env"] ? process.env[values["password-env"]] : undefined;
  const password = fromEnv ?? generated();
  try {
    if (positionals[0] === "create-workspace") {
      if (!values.name || !values.email || !values["owner-name"]) throw new Error("--name, --email and --owner-name are required");
      const result = await createWorkspaceWithOwner({ name: values.name, email: values.email, ownerName: values["owner-name"], password, workspaceId: values["workspace-id"] });
      console.log(JSON.stringify({ ...result, ...(fromEnv ? {} : { temporaryPassword: password }) }));
    } else if (positionals[0] === "reset-password") {
      if (!values.email) throw new Error("--email is required");
      const result = await resetPassword(values.email, password);
      console.log(JSON.stringify({ ...result, sessionsRevoked: true, ...(fromEnv ? {} : { temporaryPassword: password }) }));
    } else {
      throw new Error("Usage: create-workspace | reset-password (see the header of this file)");
    }
  } finally {
    await closeDb();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
