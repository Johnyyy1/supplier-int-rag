import { sql } from "drizzle-orm";
import { controlPlaneDb } from "./db/client.ts";

/**
 * Fixed-window limits shared by all app instances (one PostgreSQL row per key, in
 * Better Auth's counter table with an "app:" prefix). Defaults are conservative
 * guesses, not measurements: tune with RATE_LIMIT_<NAME>="count/seconds".
 */
export const DEFAULT_LIMITS = {
  upload: [30, 600],     // uploads and reprocessing: each starts paid extraction
  copilot: [20, 300],    // Copilot questions: each may cost up to AI_COPILOT_MAX_COST_USD
  retrieval: [120, 60],  // citation previews
  procurement: [60, 300], // comparison runs (solver)
  export: [30, 300],     // XLSX exports and original downloads
} as const satisfies Record<string, readonly [number, number]>;
export type LimitName = keyof typeof DEFAULT_LIMITS;

export function limitFor(name: LimitName, env: Record<string, string | undefined> = process.env): [number, number] {
  const raw = env[`RATE_LIMIT_${name.toUpperCase()}`];
  const match = raw?.match(/^(\d+)\/(\d+)$/);
  return match && Number(match[1]) > 0 && Number(match[2]) > 0 ? [Number(match[1]), Number(match[2])] : [...DEFAULT_LIMITS[name]];
}

/** Counts one request; returns the seconds to wait when the limit is exceeded, otherwise null. */
export async function hit(name: LimitName, subject: string, now = Date.now()): Promise<number | null> {
  const [max, seconds] = limitFor(name);
  const windowMs = seconds * 1000;
  const [row] = await controlPlaneDb().execute<{ count: number; started: string }>(sql`
    insert into auth_rate_limits (key, count, last_request) values (${`app:${name}:${subject}`}, 1, ${now})
    on conflict (key) do update set
      count = case when auth_rate_limits.last_request <= ${now - windowMs} then 1 else auth_rate_limits.count + 1 end,
      last_request = case when auth_rate_limits.last_request <= ${now - windowMs} then ${now} else auth_rate_limits.last_request end
    returning count, last_request::text as started`);
  return row.count > max ? Math.max(1, Math.ceil((Number(row.started) + windowMs - now) / 1000)) : null;
}
