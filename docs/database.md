# Database

PostgreSQL 15 or newer with two extensions: `pg_trgm` ≥ 1.4 (contrib) and `vector` (pgvector) ≥ 0.5. `npm run db:migrate` (`src/server/db/migrate.ts`) checks `pg_available_extensions` first and stops with a readable message if one is missing. Migrations 0004 and 0005 check again inside SQL (`RAISE EXCEPTION`), so a migration applied by other means also fails loudly instead of half-applying.

pgvector is required, not optional: there is no in-memory fallback. Without the extension the database does not migrate.

## Local setup

```sh
docker compose up -d postgres    # pgvector/pgvector:0.8.6-pg15 on 127.0.0.1:54329, credentials only for local use
DATABASE_URL=postgresql://si:si-local-only@127.0.0.1:54329/supplier_intelligence npm run db:migrate
```

On an existing Homebrew PostgreSQL install pgvector for that server version (`brew install pgvector`, then restart). Managed hosts (RDS, Cloud SQL, Azure, Supabase, Neon) offer `vector` as an allow-listed extension. Check this for the chosen host before deploying.

## Migrations

| # | Adds | Rollback |
| --- | --- | --- |
| 0000 | M1 ingestion: workspaces, projects, suppliers, documents, versions, jobs, runs, extracted offers and items | `rollback/0000_ingestion_pipeline.down.sql` |
| 0001–0003 | From `2307b7c`, verbatim (some databases already have them): review events, matching runs and events | `0001_review.down.sql`, `0003_matching.down.sql` |
| 0004 | `pg_trgm`; canonical `products`, `supplier_products` (identity key, normalized attributes, versioned representation), `match_candidates`, `match_decisions`; matching queue columns `run_after`, `locked_at`, `locked_by`, `last_error`, `cursor` | `0004_m2_product_identity.down.sql` |
| 0005 | `vector`; `product_embeddings` keyed by (supplier product, model key), with a `CHECK` that the vector has the declared dimensions | `0005_pgvector_embeddings.down.sql` |

Rollbacks run newest first and are tested to return the schema to 0003 (`src/server/db/migrations.test.ts`). They drop M2 data: back up first.

### Verified upgrade paths (2026-12-13)

- **Fresh database → 0005:** in CI and in `migrations.test.ts`.
- **M1-only database (0000) with data → 0005:** same schema as a fresh install; the M1 rows are unchanged (md5 per table) and re-running is a no-op (`migrations.test.ts`).
- **Copy of the local development database (has 0000–0003) → 0005:** restored from `pg_dump` into an isolated server. 11 tables are byte-identical to the original and `matching_runs` keeps its original columns; the schema afterwards equals a fresh install. The real development database was not migrated.

## Embeddings

- One row per supplier product and **model key** (`provider:model:dimensions[:version]`). Vectors of different models are never compared: the semantic query filters on the model key.
- `input_hash` = hash of (representation version, representation text). Indexing re-embeds only rows whose hash changed, so it is idempotent and resumable.
- Representation text: description, manufacturer, part number, GTIN and category. **Never prices** or commercial terms.
- Search is exact cosine KNN with no ANN index. That is enough for thousands of products per workspace. Add HNSW (per model key, as a partial index) when measured latency needs it.

## Tests use their own databases

Integration tests (`TEST_DATABASE_URL`) and the matching evaluation (`EVAL_DATABASE_URL`) **truncate** their database. Point them only at disposable databases, never at one with real data. `migrations.test.ts` creates and drops `si_mig_*` databases on the test server.
