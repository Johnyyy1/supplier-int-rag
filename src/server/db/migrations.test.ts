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

test("the M2, M2.1, M2.2 and M4 rollback scripts return the schema to migration 0003", { skip }, async () => {
  const at3 = await database("at3");
  await migrateTo(at3, 4);
  const at5 = await database("at5");
  await migrateTo(at5, 6);
  const at6 = await database("at6");
  await migrateTo(at6, 7);
  const at7 = await database("at7");
  await migrateTo(at7, 8);
  const full = await database("down");
  await migrateTo(full);
  await full.unsafe(await readFile("drizzle/rollback/0008_m4_copilot_conversations.down.sql", "utf8"));
  assert.deepEqual(await shape(full), await shape(at7), "0008 rollback returns to 0007");
  await full.unsafe(await readFile("drizzle/rollback/0007_m22_commercial_terms_rag.down.sql", "utf8"));
  assert.deepEqual(await shape(full), await shape(at6), "0007 rollback returns to 0006");
  await full.unsafe(await readFile("drizzle/rollback/0006_m21_procurement.down.sql", "utf8"));
  assert.deepEqual(await shape(full), await shape(at5), "0006 rollback returns to 0005");
  for (const file of ["0005_pgvector_embeddings", "0004_m2_product_identity"]) await full.unsafe(await readFile(`drizzle/rollback/${file}.down.sql`, "utf8"));
  assert.deepEqual(await shape(full), await shape(at3));
  await Promise.all([at3.end(), at5.end(), at6.end(), at7.end(), full.end()]);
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

test("an M2.1 database (0006) with documents upgrades to 0007 unchanged; documents stay visible", { skip }, async () => {
  const fresh = await database("fresh7");
  await migrateTo(fresh);
  const m21 = await database("m21");
  await migrateTo(m21, 7);
  await m21`insert into workspaces (id, name) values ('00000000-0000-4000-8000-000000000001', 'W')`;
  await m21`insert into projects (id, workspace_id, name, base_currency) values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'P', 'CZK')`;
  await m21`insert into suppliers (id, workspace_id, name, normalized_name) values ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'S', 's')`;
  await m21`insert into documents (workspace_id, project_id, supplier_id, filename, format) values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', 'a.pdf', 'pdf')`;
  const fingerprint = () => m21`select md5(string_agg(t::text, '|' order by t::text)) as d from (select id, workspace_id, project_id, supplier_id, filename, format, created_at from documents) t`;
  const before = await fingerprint();
  await migrateTo(m21);
  assert.deepEqual(await shape(m21), await shape(fresh));
  assert.deepEqual(await fingerprint(), before);
  assert.equal((await m21`select count(*)::int as n from documents where deleted_at is null`)[0].n, 1);
  await Promise.all([fresh.end(), m21.end()]);
});

test("a populated M3 database (0007) upgrades to 0008 with its rows unchanged and a fresh-install schema", { skip }, async () => {
  const fresh = await database("fresh8");
  await migrateTo(fresh);
  const m3 = await database("m3");
  await migrateTo(m3, 8);
  await m3`insert into workspaces (id, name) values ('00000000-0000-4000-8000-000000000001', 'W')`;
  await m3`insert into projects (id, workspace_id, name, base_currency) values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'P', 'CZK')`;
  const fingerprint = () => m3`select md5(string_agg(t::text, '|' order by t::text)) as p from projects t`;
  const before = await fingerprint();
  await migrateTo(m3);
  assert.deepEqual(await shape(m3), await shape(fresh));
  assert.deepEqual(await fingerprint(), before);
  assert.equal((await m3`select count(*)::int as n from copilot_conversations`)[0].n, 0);
  await Promise.all([fresh.end(), m3.end()]);
});
