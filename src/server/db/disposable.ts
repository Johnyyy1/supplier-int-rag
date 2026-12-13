// Tests and evaluations TRUNCATE their database. They only run against a
// database explicitly marked disposable, so a mistyped TEST_DATABASE_URL can
// never empty real data. Create the marked databases with:
//   npm run db:test:create            (Docker server from docker-compose.yml)
//   DB_ADMIN_URL=postgres://…/postgres npm run db:test:create
import postgres from "postgres";

export const DISPOSABLE_MARK = "si:disposable";
export const TEST_DATABASES = ["si_test", "si_eval", "si_e2e"] as const;

/** Throws unless the database behind `url` carries `COMMENT ON DATABASE … IS 'si:disposable'`. */
export async function assertDisposable(url: string) {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql<{ name: string; mark: string | null }[]>`
      select current_database() as name, shobj_description(oid, 'pg_database') as mark from pg_database where datname = current_database()`;
    if (row?.mark !== DISPOSABLE_MARK)
      throw new Error(`Refusing to truncate database "${row?.name}": it is not marked disposable (${DISPOSABLE_MARK}). Use npm run db:test:create.`);
  } finally {
    await sql.end();
  }
}

/** Creates (if missing), marks and migrates the disposable databases next to `adminUrl`. */
async function main() {
  const adminUrl = process.env.DB_ADMIN_URL ?? "postgresql://si:si-local-only@127.0.0.1:54329/postgres";
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  const { execFileSync } = await import("node:child_process");
  try {
    for (const name of TEST_DATABASES) {
      const [exists] = await admin`select 1 from pg_database where datname = ${name}`;
      if (!exists) await admin.unsafe(`create database ${name}`);
      await admin.unsafe(`comment on database ${name} is '${DISPOSABLE_MARK}'`);
      const url = adminUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
      execFileSync(process.execPath, ["src/server/db/migrate.ts"], { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" });
      console.log(`${name}: ${exists ? "existing" : "created"}, marked disposable, migrated`);
    }
  } finally {
    await admin.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
