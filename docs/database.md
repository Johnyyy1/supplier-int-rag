# Database

PostgreSQL 15 or newer with two extensions: `pg_trgm` ≥ 1.4 (contrib) and `vector` (pgvector) ≥ 0.5. `npm run db:migrate` (`src/server/db/migrate.ts`) checks `pg_available_extensions` first and stops with a readable message if one is missing. Migrations 0004 and 0005 check again inside SQL (`RAISE EXCEPTION`), so a migration applied by other means also fails loudly instead of half-applying.

pgvector is required, not optional: there is no in-memory fallback. Without the extension the database does not migrate.

## Local setup

Compatibility: PostgreSQL 15 + pgvector 0.8.6 (`pgvector/pgvector:0.8.6-pg15`, pinned in `docker-compose.yml`), `pg_trgm` from contrib. CI uses the same image.

```sh
npm run db:up                    # docker compose up -d --wait postgres; 127.0.0.1:54329, credentials only for local use
DATABASE_URL=postgresql://si:si-local-only@127.0.0.1:54329/supplier_intelligence npm run db:migrate
DATABASE_URL=… npm run db:check  # read-only: server version, extensions, applied migrations, problems (JSON)
npm run db:down                  # docker compose stop postgres; data stays in the named volume
```

Data persists in the named volume `supplier-intelligence_pgdata`. `docker compose down` keeps it; only `docker compose down -v` deletes it.

### Backup and restore

`scripts/restore-drill.sh <source-url>` runs the whole drill: `pg_dump -Fc` of the source (read-only), restore into a new database marked `si:disposable`, then a comparison of every public table's row count and content hash, the row-level security policies, the `app_*` functions, the migration count and the extensions, and finally a drop of the copy (`KEEP=1` keeps it). Roles are cluster-wide and not in a dump: on a new server restore `pg_dumpall --roles-only` (or create `si_app` and the login role, below) first.

Verified 2026-12-16 on the disposable `si_e2e` (35 tables after the browser tests): identical, dump 0 s, restore 1 s, 249 KB. On the kept copy the restricted role saw 0 projects without a tenant scope and 2 inside the dev workspace's scope. Timings for a production-sized database are not measured.

### Application role

Migrations run as the database owner. The application connects as a login role that is a member of `si_app` and has neither SUPERUSER nor BYPASSRLS; `/api/ready` reports not ready in production otherwise.

```sql
CREATE ROLE si_web LOGIN PASSWORD '…' NOBYPASSRLS IN ROLE si_app;
```

Operator tools that read across workspaces (`identity-admin.ts`, `storage-migrate.ts`, `restore-drill.sh`) run as the owner from an operator machine, never in the web process.

Manual commands, for reference:

```sh
docker compose exec -T postgres pg_dump -U si -Fc <db> > backup.dump
docker compose exec -T postgres createdb -U si <new_db>
docker compose exec -T postgres pg_restore -U si -d <new_db> --no-owner < backup.dump
```

Verified 2026-12-13 on the disposable `si_e2e`: restored into a scratch database, row counts of procurement, review and matching tables and an md5 over stored comparison results were identical; the scratch database was dropped. Restore into a **new** database and switch `DATABASE_URL`; never restore over a live one. For the Homebrew server use the same commands without `docker compose exec -T postgres`.

On an existing Homebrew PostgreSQL install pgvector for that server version (`brew install pgvector`, then restart). Managed hosts (RDS, Cloud SQL, Azure, Supabase, Neon) offer `vector` as an allow-listed extension. Check this for the chosen host before deploying.

## Migrations

| # | Adds | Rollback |
| --- | --- | --- |
| 0000 | M1 ingestion: workspaces, projects, suppliers, documents, versions, jobs, runs, extracted offers and items | `rollback/0000_ingestion_pipeline.down.sql` |
| 0001–0003 | From `2307b7c`, verbatim (some databases already have them): review events, matching runs and events | `0001_review.down.sql`, `0003_matching.down.sql` |
| 0004 | `pg_trgm`; canonical `products`, `supplier_products` (identity key, normalized attributes, versioned representation), `match_candidates`, `match_decisions`; matching queue columns `run_after`, `locked_at`, `locked_by`, `last_error`, `cursor` | `0004_m2_product_identity.down.sql` |
| 0005 | `vector`; `product_embeddings` keyed by (supplier product, model key), with a `CHECK` that the vector has the declared dimensions | `0005_pgvector_embeddings.down.sql` |
| 0006 | M2.1: `procurement_requests`, `procurement_request_versions`, `offer_terms`, `procurement_comparisons` (additive; see [procurement.md](procurement.md)) | `0006_m21_procurement.down.sql` |
| 0007 | M2.2 adds `commercial_terms`, append-only `commercial_term_events`, `document_chunks`, `document_chunk_embeddings` and `documents.deleted_at` | `0007_m22_commercial_terms_rag.down.sql` |
| 0008 | M4 adds `copilot_conversations` (workspace, owner, optional project, pinned context ids, soft delete) and `copilot_messages` (role, status, verified answer, memory, trace id, metrics). Additive. See [copilot.md](copilot.md) | `0008_m4_copilot_conversations.down.sql` |
| 0009 | M5.1 identity: `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_rate_limits`, `workspace_members`, `workspace_invitations`, `copilot_turn_leases`; `workspaces.slug/logo/metadata` (existing rows get `slug = id`); `copilot_messages.request_key` with a unique partial index. Additive. See [authentication.md](authentication.md) | `0009_m5_identity.down.sql` |
| 0010 | M5.1 tenant isolation: role `si_app` (NOLOGIN, no BYPASSRLS), row-level security policy `tenant_isolation` on 27 tables, 40 composite tenant foreign keys, insert-only grants on 6 audit tables, four SECURITY DEFINER worker functions. Refuses to apply if existing rows already reference another workspace. See [tenancy.md](tenancy.md) | `0010_m5_tenant_isolation.down.sql` (keeps the role) |

Rollbacks run newest first and are tested to return the schema to 0009, 0008, 0007, 0005 and then 0003. A populated 0008 database upgrades to 0010 with every row unchanged and the same schema as a fresh install (`migrations.test.ts`). Earlier: rollbacks were tested to return the schema to 0007, 0005 and then 0003 (`src/server/db/migrations.test.ts`). A populated 0007 database upgrades to 0008 with its rows unchanged and the same schema as a fresh install. Rolling back 0008 deletes all Copilot conversations. Rolling back 0007 destroys review history and makes deleted documents visible again. Back up first.

### Verified upgrade paths (2026-12-13)

- **Fresh database → 0005:** in CI and in `migrations.test.ts`.
- **M1-only database (0000) with data → 0005:** same schema as a fresh install; the M1 rows are unchanged (md5 per table) and re-running is a no-op (`migrations.test.ts`).
- **M2 database (0005) with matching data → 0006:** all M2 tables unchanged (md5 per table), procurement tables empty (`migrations.test.ts`).
- **Copy of the local development database (has 0000–0003) → 0005:** restored from `pg_dump` into an isolated server. 11 tables are byte-identical to the original and `matching_runs` keeps its original columns; the schema afterwards equals a fresh install. The real development database was not migrated.

## Embeddings

- One row per supplier product and **model key** (`provider:model:dimensions[:version]`). Vectors of different models are never compared: the semantic query filters on the model key.
- `input_hash` = hash of (representation version, representation text). Indexing re-embeds only rows whose hash changed, so it is idempotent and resumable.
- Representation text: description, manufacturer, part number, GTIN and category. **Never prices** or commercial terms.
- Search is exact cosine KNN with no ANN index. That is enough for thousands of products per workspace. Add HNSW (per model key, as a partial index) when measured latency needs it.

## Tests use their own databases

Integration tests (`TEST_DATABASE_URL`), the matching and document retrieval evaluations (`EVAL_DATABASE_URL`) and the procurement browser seed (`e2e/seed-procurement.ts`) **truncate** their database. They refuse to run unless the database carries the marker `COMMENT ON DATABASE … IS 'si:disposable'` (`src/server/db/disposable.ts`); a database with real data is never marked. `npm run db:test:create` creates, marks and migrates `si_test`, `si_eval` and `si_e2e` on the Docker server (`DB_ADMIN_URL` to override). CI marks its database the same way. `migrations.test.ts` creates and drops `si_mig_*` databases, only on a server whose test database is marked.

### Inventory of the local Docker server (2026-12-15)

`si_localcopy` lives on the Docker PostgreSQL server at `127.0.0.1:54329` in the compose volume. It preserves real development records for upgrade comparison, including supplier identities, commercial values, parsed content and private storage references. Protect it and its backups like the originals. Never mark it disposable, delete it, index it, send it to providers or use it for seeds. Keep the Homebrew database and `.data/` untouched. Only `si_test`, `si_eval` and `si_e2e` are disposable here.

For a marked disposable database migrated through 0007, run `DATABASE_URL=… node src/server/documents/backfill.ts`. It reads stored parsed runs, reconstructs product row membership and writes missing deterministic artifacts transactionally per run. It skips deleted documents, failed runs and runs already containing artifacts. It does not repair partial runs or generate vectors.

| Database | Purpose | Marked disposable |
| --- | --- | --- |
| `supplier_intelligence` | default dev database of the compose file | no |
| `si_test`, `si_eval` | integration tests, matching evaluation | yes |
| `si_e2e` | procurement and Copilot browser checks (created in the M2.1 cycle) | yes |
| `si_ci`, `si_ui`, `si_fresh03`, `si_fresh_all` | leftovers of earlier verification cycles (CI rehearsal, UI checks, fresh-install checks) | no |
| `si_localcopy` | restored copy of the real development data from the M2 upgrade check | no; **protected real data, preserve** |

The leftovers were not created in this cycle and were left untouched. The real development database is the Homebrew PostgreSQL 15.20 `supplier_intelligence` on the default port (no pgvector, migrations 0000–0003); it was only read, never migrated. The Homebrew server also hosts older `supplier_intelligence_test`, `_m15_test` and `_m2_test` databases.
