import { createHash, timingSafeEqual } from "node:crypto";
import { getDb, schema } from "./db/client.ts";

export interface Session {
  workspaceId: string;
  userId: string;
}

export const DEV_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const digest = (value: string) => createHash("sha256").update(value).digest();

/** Single-workspace self-hosted access. Use HTTPS outside local development. */
export function resolveSession(request: Request, env: Record<string, string | undefined> = process.env): Session | null {
  if (env.AUTH_MODE === "dev" && env.NODE_ENV !== "production")
    return { workspaceId: DEV_WORKSPACE_ID, userId: "local-dev" };
  if (env.AUTH_MODE !== "basic" || !env.AUTH_USERNAME || !env.AUTH_PASSWORD || env.AUTH_PASSWORD.length < 16 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.AUTH_WORKSPACE_ID ?? "")) return null;
  const header = request.headers.get("authorization") ?? "";
  if (!/^Basic /i.test(header)) return null;
  const supplied = Buffer.from(header.slice(6), "base64").toString("utf8");
  if (!timingSafeEqual(digest(supplied), digest(`${env.AUTH_USERNAME}:${env.AUTH_PASSWORD}`))) return null;
  return { workspaceId: env.AUTH_WORKSPACE_ID!.toLowerCase(), userId: env.AUTH_USERNAME };
}

export async function getSession(request: Request): Promise<Session | null> {
  const session = resolveSession(request);
  if (!session) return null;
  await getDb().insert(schema.workspaces)
    .values({ id: session.workspaceId, name: "Pracovní prostor" }).onConflictDoNothing();
  return session;
}
