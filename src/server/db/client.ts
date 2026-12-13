import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.ts";

export class BackendUnavailableError extends Error {}

function create() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new BackendUnavailableError("DATABASE_URL is not set");
  const client = postgres(url, { max: Number(process.env.DATABASE_POOL_SIZE ?? 5), onnotice: () => {} });
  return { db: drizzle(client, { schema }), client };
}

type Connection = ReturnType<typeof create>;
// Survives dev hot reloads, so each reload does not open a new pool.
const globalRef = globalThis as typeof globalThis & { __siDb?: Connection };

export function getDb() {
  globalRef.__siDb ??= create();
  return globalRef.__siDb.db;
}

export async function closeDb() {
  await globalRef.__siDb?.client.end({ timeout: 5 });
  globalRef.__siDb = undefined;
}

export type Db = ReturnType<typeof getDb>;
export { schema };

/** PostgreSQL error code (e.g. "23505"), also when drizzle wraps the driver error. */
export const pgCode = (error: unknown): string | undefined =>
  (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
