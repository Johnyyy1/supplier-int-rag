import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { authMode } from "./auth.ts";
import { getDb, type Db } from "./db/client.ts";
import { appEnv } from "./identity.ts";

type Env = Record<string, string | undefined>;

const sameSecret = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Readiness for load balancers and monitoring (docs/operations.md). Public
 * callers learn only ready or not; queue depths and failures need OPS_TOKEN.
 * Production refuses to report ready with a database role that bypasses
 * row-level security, with Basic Auth, or with originals on local disk.
 */
export async function readiness(input: { env?: Env; authorization?: string | null; db?: Db } = {}) {
  const { env = process.env, authorization = null, db = getDb() } = input;
  const problems: string[] = [];
  let details: Record<string, unknown> = {};
  const production = appEnv(env) === "production";
  try {
    if (production && authMode(env) !== "session") problems.push("auth_mode");
  } catch {
    problems.push("auth_config");
  }
  if (production && env.STORAGE_DRIVER !== "s3") problems.push("storage_driver");
  try {
    const [role] = await db.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`);
    if (production && (role.rolsuper || role.rolbypassrls)) problems.push("database_role_bypasses_isolation");
    const token = env.OPS_TOKEN;
    if (token && token.length >= 32 && authorization && sameSecret(authorization, `Bearer ${token}`)) {
      const [{ stats }] = await db.execute<{ stats: Record<string, unknown> }>(sql`select app_queue_stats() as stats`);
      details = { queues: stats };
    }
  } catch {
    problems.push("database");
  }
  return { ready: problems.length === 0, problems, ...details };
}
