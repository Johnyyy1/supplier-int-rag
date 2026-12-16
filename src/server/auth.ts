import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { controlPlaneDb, schema } from "./db/client.ts";
import type { WorkspaceRole } from "./db/schema.ts";
import { appEnv, getAuth } from "./identity.ts";

/**
 * Who is asking, for which workspace, with which role. Derived on every request
 * from the authenticated identity and the current membership row, never from a
 * workspace id the client or a model supplied (docs/authentication.md).
 */
export interface Session {
  workspaceId: string;
  userId: string;
  role?: WorkspaceRole;
}

export type Access = "read" | "write" | "admin";
const RANK: Record<WorkspaceRole, number> = { viewer: 0, analyst: 1, admin: 2, owner: 3 };
const NEEDS: Record<Access, number> = { read: 0, write: 1, admin: 2 };
/** viewer: read, ask the Copilot, export. analyst: also upload, review, match, compare. admin/owner: also members. */
export const can = (role: WorkspaceRole, access: Access) => RANK[role] >= NEEDS[access];

export const DEV_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = (value: string) => createHash("sha256").update(value).digest();
type Env = Record<string, string | undefined>;

/** The configured mode, refusing the shared-credential modes where they must not run. */
export function authMode(env: Env = process.env): "session" | "dev" | "basic" {
  const stage = appEnv(env);
  if (env.AUTH_MODE === "dev") {
    if (stage !== "local" || env.NODE_ENV === "production") throw new Error("AUTH_MODE=dev is only allowed in local development");
    return "dev";
  }
  if (env.AUTH_MODE === "basic") {
    // One shared credential, no users or roles: acceptable for a private preview, never for production access.
    if (stage === "production") throw new Error("AUTH_MODE=basic is not allowed when APP_ENV is production; use session sign-in");
    return "basic";
  }
  return "session";
}

/** Single shared credential for local or preview deployments. Use HTTPS. */
export function resolveBasic(request: Request, env: Env = process.env): Session | null {
  if (!env.AUTH_USERNAME || !env.AUTH_PASSWORD || env.AUTH_PASSWORD.length < 16 || !UUID.test(env.AUTH_WORKSPACE_ID ?? "")) return null;
  const header = request.headers.get("authorization") ?? "";
  if (!/^Basic /i.test(header)) return null;
  const supplied = Buffer.from(header.slice(6), "base64").toString("utf8");
  if (!timingSafeEqual(digest(supplied), digest(`${env.AUTH_USERNAME}:${env.AUTH_PASSWORD}`))) return null;
  return { workspaceId: env.AUTH_WORKSPACE_ID!.toLowerCase(), userId: env.AUTH_USERNAME, role: "owner" };
}

/** The user's role in a workspace from the membership table, or null when there is no membership (revoked or never granted). */
export async function membershipRole(userId: string, workspaceId: string): Promise<WorkspaceRole | null> {
  if (!UUID.test(userId) || !UUID.test(workspaceId)) return null;
  const [member] = await controlPlaneDb().select({ role: schema.workspaceMembers.role }).from(schema.workspaceMembers)
    .where(and(eq(schema.workspaceMembers.workspaceId, workspaceId), eq(schema.workspaceMembers.userId, userId)));
  return (member?.role as WorkspaceRole | undefined) ?? null;
}

export type SessionResult = { session: Session } | { error: "unauthenticated" | "no_workspace" };

export async function resolveSession(request: Request, env: Env = process.env): Promise<SessionResult> {
  const mode = authMode(env);
  if (mode === "dev") return { session: { workspaceId: DEV_WORKSPACE_ID, userId: "local-dev", role: "owner" } };
  if (mode === "basic") {
    const session = resolveBasic(request, env);
    if (!session) return { error: "unauthenticated" };
    await ensureWorkspace(session.workspaceId);
    return { session };
  }
  const result = await getAuth().api.getSession({ headers: request.headers });
  if (!result) return { error: "unauthenticated" };
  const workspaceId = (result.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  if (!workspaceId) return { error: "no_workspace" };
  // Checked on every request: removing a member takes effect at once, sessions included.
  const role = await membershipRole(result.user.id, workspaceId);
  if (!role) return { error: "no_workspace" };
  return { session: { workspaceId, userId: result.user.id, role } };
}

async function ensureWorkspace(id: string) {
  await controlPlaneDb().insert(schema.workspaces).values({ id, name: "Pracovní prostor", slug: id }).onConflictDoNothing();
}
