// Migration validation against a real server: fresh install, upgrade of an
// M1 database that holds data, and the M2 rollback scripts. Creates and drops
// its own throwaway databases next to TEST_DATABASE_URL; skipped without it.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "TEST_DATABASE_URL not set";
// Creates its own si_mig_* databases, but only on a server whose test database is marked disposable.
if (url) await (await import("./disposable.ts")).assertDisposable(url);
const created: string[] = [];
const temps: string[] = [];

async function database(name: string) {
  const admin = postgres(url!.replace(/\/[^/?]+(\?|$)/, "/postgres$1"), { max: 1, onnotice: () => {} });
  const db = `si_mig_${process.pid}_${name}`;
  await admin.unsafe(`drop database if exists ${db}`);
  await admin.unsafe(`create database ${db}`);
  await admin.end();
  created.push(db);
  return postgres(url!.replace(/\/[^/?]+(\?|$)/, `/${db}$1`), { max: 1, onnotice: () => {} });
}

/** Applies the first `count` migrations of drizzle/ (all when omitted). */
async function migrateTo(sql: postgres.Sql, count?: number) {
  const dir = await mkdtemp(path.join(tmpdir(), "si-mig-"));
  temps.push(dir);
  await cp("drizzle", dir, { recursive: true });
  const journalPath = path.join(dir, "meta/_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.entries = journal.entries.slice(0, count);
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(drizzle(sql), { migrationsFolder: dir });
}

/** Tables, columns, indexes and constraints of the public schema, order-independent. */
async function shape(sql: postgres.Sql) {
  const columns = await sql`select table_name, column_name, data_type, udt_name, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`;
  const indexes = await sql`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2`;
  const constraints = await sql`select c.conrelid::regclass::text as tbl, c.conname, pg_get_constraintdef(c.oid) as def from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' order by 1, 2`;
  return JSON.parse(JSON.stringify({ columns, indexes, constraints }));
}

after(async () => {
  if (skip) return;
  const admin = postgres(url!.replace(/\/[^/?]+(\?|$)/, "/postgres$1"), { max: 1, onnotice: () => {} });
  for (const db of created) await admin.unsafe(`drop database if exists ${db} with (force)`);
  await admin.end();
  for (const dir of temps) await rm(dir, { recursive: true, force: true });
});

test("an M1 database with data upgrades to the same schema as a fresh install, data intact", { skip }, async () => {
  const fresh = await database("fresh");
  await migrateTo(fresh);
  const m1 = await database("m1");
  await migrateTo(m1, 1);
  await m1`insert into workspaces (id, name) values ('00000000-0000-4000-8000-000000000001', 'W')`;
  await m1`insert into projects (workspace_id, name, base_currency) values ('00000000-0000-4000-8000-000000000001', 'P', 'CZK')`;
  await m1`insert into suppliers (workspace_id, name, normalized_name) values ('00000000-0000-4000-8000-000000000001', 'S', 's')`;
  const before = await m1`select (select md5(string_agg(t::text, '|' order by t::text)) from projects t) as p, (select md5(string_agg(t::text, '|' order by t::text)) from suppliers t) as s`;
  await migrateTo(m1);
  assert.deepEqual(await shape(m1), await shape(fresh));
  assert.deepEqual(await m1`select (select md5(string_agg(t::text, '|' order by t::text)) from projects t) as p, (select md5(string_agg(t::text, '|' order by t::text)) from suppliers t) as s`, before);
  const [{ n }] = await m1`select count(*)::int as n from drizzle.__drizzle_migrations`;
  assert.equal(n, JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")).entries.length);
  await migrateTo(m1);
  assert.deepEqual(await shape(m1), await shape(fresh), "re-running is a no-op");
  await Promise.all([fresh.end(), m1.end()]);
});

test("the M2 and M2.1 rollback scripts return the schema to migration 0003", { skip }, async () => {
  const at3 = await database("at3");
  await migrateTo(at3, 4);
  const at5 = await database("at5");
  await migrateTo(at5, 6);
  const full = await database("down");
  await migrateTo(full);
  await full.unsafe(await readFile("drizzle/rollback/0006_m21_procurement.down.sql", "utf8"));
  assert.deepEqual(await shape(full), await shape(at5), "0006 rollback returns to 0005");
  for (const file of ["0005_pgvector_embeddings", "0004_m2_product_identity"]) await full.unsafe(await readFile(`drizzle/rollback/${file}.down.sql`, "utf8"));
  assert.deepEqual(await shape(full), await shape(at3));
  await Promise.all([at3.end(), at5.end(), full.end()]);
});

test("an M2 database (0005) with matching data upgrades to 0006 unchanged", { skip }, async () => {
  const fresh = await database("fresh6");
  await migrateTo(fresh);
  const m2 = await database("m2");
  await migrateTo(m2, 6);
  await m2`insert into workspaces (id, name) values ('00000000-0000-4000-8000-000000000001', 'W')`;
  await m2`insert into products (workspace_id, name, category, created_by) values ('00000000-0000-4000-8000-000000000001', 'CYKY-J 3x2,5', 'cable', 'system')`;
  const fingerprint = () => m2`select (select md5(string_agg(t::text, '|' order by t::text)) from products t) as p, (select md5(string_agg(t::text, '|' order by t::text)) from workspaces t) as w`;
  const before = await fingerprint();
  await migrateTo(m2);
  assert.deepEqual(await shape(m2), await shape(fresh));
  assert.deepEqual(await fingerprint(), before);
  await Promise.all([fresh.end(), m2.end()]);
});
