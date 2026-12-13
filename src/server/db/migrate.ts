// Applies drizzle/ migrations in one transaction after checking that the
// server offers the extensions they need. Run: npm run db:migrate
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

export const REQUIRED_EXTENSIONS = { pg_trgm: "1.4", vector: "0.5.0" } as const;

export function atLeast(version: string, minimum: string) {
  const [a, b] = [version, minimum].map((v) => v.split(".").map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** Missing or too old extensions, as readable problems. Empty when the server is ready. */
export async function extensionProblems(sql: postgres.Sql) {
  const rows = await sql<{ name: string; default_version: string }[]>`select name, default_version from pg_available_extensions where name in ${sql(Object.keys(REQUIRED_EXTENSIONS))}`;
  return Object.entries(REQUIRED_EXTENSIONS).flatMap(([name, minimum]) => {
    const found = rows.find((r) => r.name === name);
    if (!found) return [`Extension "${name}" is not installed on this PostgreSQL server.`];
    return atLeast(found.default_version, minimum) ? [] : [`Extension "${name}" ${found.default_version} is older than the required ${minimum}.`];
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const problems = await extensionProblems(sql);
    if (problems.length) {
      console.error(`${problems.join("\n")}\nSee docs/database.md (docker compose up -d postgres gives a ready server). Nothing was migrated.`);
      process.exitCode = 1;
      return;
    }
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    const [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from drizzle.__drizzle_migrations`;
    console.log(`Migrations applied; ${count} recorded.`);
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
