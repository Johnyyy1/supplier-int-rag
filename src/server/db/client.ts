import { AsyncLocalStorage } from "node:async_hooks";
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
const globalRef = globalThis as typeof globalThis & { __siDb?: Connection; __siTenant?: AsyncLocalStorage<{ workspaceId: string; db: Db }> };
const tenantScope = (globalRef.__siTenant ??= new AsyncLocalStorage());

const pool = () => (globalRef.__siDb ??= create());

/**
 * Inside runAsTenant, the workspace's database; outside, the unscoped pool. With
 * the restricted si_app role (docs/tenancy.md) the unscoped pool sees no tenant
 * rows at all, so a code path that forgot its scope fails closed.
 */
export function getDb(): Db {
  return tenantScope.getStore()?.db ?? pool().db;
}

/** Control-plane access (identity, memberships), never tenant data: always the unscoped pool. */
export const controlPlaneDb = (): Db => pool().db;

/** The workspace of the current tenant scope, if any. */
export const currentWorkspaceId = () => tenantScope.getStore()?.workspaceId ?? null;

/**
 * Runs fn with every query bound to one workspace. Each standalone statement and
 * each transaction is its own transaction that first runs
 * set_config('app.workspace_id', id, true): the setting ends with the transaction,
 * so a pooled connection never carries it to the next request. Isolation levels
 * still work: SET TRANSACTION is sent before the tenant setting.
 */
export function runAsTenant<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
  const current = tenantScope.getStore();
  if (current) {
    if (current.workspaceId !== workspaceId) return Promise.reject(new Error("Tenant scope cannot change inside another tenant scope"));
    return fn();
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId)) return Promise.reject(new Error("Invalid workspace id"));
  const { client } = pool();
  const db = drizzle(tenantClient(client, workspaceId) as unknown as postgres.Sql, { schema });
  return tenantScope.run({ workspaceId, db }, fn);
}

type Tx = postgres.TransactionSql;
type Result = postgres.PendingQuery<postgres.Row[]>;

/** The subset of postgres.Sql that drizzle's postgres-js session uses: unsafe() and begin(). */
function tenantClient(base: postgres.Sql, workspaceId: string) {
  const setTenant = (sql: Tx) => sql`select set_config('app.workspace_id', ${workspaceId}, true)`;
  // drizzle either awaits unsafe() or calls .values() on it; run lazily so only one of the two executes.
  const lazy = (run: (values: boolean) => Promise<unknown>) => ({
    then: (ok?: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => run(false).then(ok, fail),
    values: () => run(true),
  });
  const exec = (sql: Pick<Tx, "unsafe">, query: string, params: unknown[] | undefined, options: unknown, values: boolean) => {
    const pending = sql.unsafe(query, params as postgres.ParameterOrJSON<never>[], options as postgres.UnsafeQueryOptions) as Result;
    return values ? pending.values() : pending;
  };
  return {
    options: base.options,
    unsafe: (query: string, params?: unknown[], options?: unknown) =>
      lazy((values) => base.begin(async (sql) => {
        await setTenant(sql);
        return exec(sql, query, params, options, values);
      }) as Promise<unknown>),
    begin: (fn: (sql: Tx) => Promise<unknown>) => base.begin(async (sql) => {
      let ready: Promise<unknown> | undefined;
      const scoped = new Proxy(sql, {
        get(target, prop) {
          if (prop === "unsafe")
            return (query: string, params?: unknown[], options?: unknown) => lazy(async (values) => {
              if (!ready) {
                // drizzle sends SET TRANSACTION first when an isolation level is requested; it must precede any query.
                if (/^\s*set transaction/i.test(query)) {
                  ready = Promise.resolve(exec(target, query, params, options, false)).then(() => setTenant(target));
                  return ready;
                }
                ready = setTenant(target);
              }
              await ready;
              return exec(target, query, params, options, values);
            });
          if (prop === "savepoint")
            return async (...args: unknown[]) => {
              await (ready ??= setTenant(target));
              return (target.savepoint as (...a: unknown[]) => Promise<unknown>)(...args);
            };
          const value = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return fn(scoped);
    }),
  };
}

export async function closeDb() {
  await globalRef.__siDb?.client.end({ timeout: 5 });
  globalRef.__siDb = undefined;
}

export type Db = ReturnType<typeof create>["db"];
export { schema };

/** PostgreSQL error code (e.g. "23505"), also when drizzle wraps the driver error. */
export const pgCode = (error: unknown): string | undefined =>
  (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
