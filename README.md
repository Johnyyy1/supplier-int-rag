<img src="assets/icon.svg" width="64" height="64" alt="">

# Supplier Intelligence

B2B procurement intelligence for Czech wholesalers of electrical installation material. See [PRD.md](PRD.md).

The comparison workspace runs on fictional demo data. Real supplier documents (PDF, XLSX, CSV) can be uploaded into your own projects: a background worker parses them, recognized tables are mapped deterministically, a model cites the cells for everything else, and deterministic code validates and stores the values with their source locations. See [docs/ingestion-pipeline.md](docs/ingestion-pipeline.md). Reviewed lines are matched to canonical products across suppliers (identifiers and attribute rules decide; lexical and optional vector retrieval only propose candidates; people confirm the rest). Price comparison of real offers is the next milestone. Self-hosted API access supports HTTP Basic authentication; local development has an explicit dev mode. Originals use a private S3-compatible bucket or shared private disk.

## Run

```sh
npm install
npm run dev                  # demo only; uploads need the backend below
```

With the document pipeline (PostgreSQL and an extraction provider, configured in `.env.local` as described in [docs/ingestion-pipeline.md](docs/ingestion-pipeline.md#configuration)):

The database needs `pg_trgm` and pgvector ([docs/database.md](docs/database.md)). The bundled container has both:

```sh
docker compose up -d postgres  # then DATABASE_URL=postgresql://si:si-local-only@127.0.0.1:54329/supplier_intelligence
npm run db:migrate
npm run dev
npm run worker               # second terminal
```

## Check

```sh
npm run typecheck && npm run lint && npm test
TEST_DATABASE_URL=postgresql://si:si-local-only@127.0.0.1:54329/si_test npm test   # + database integration tests (truncates it)
npm run build
# With npm run dev on port 3000 (needs local Chrome):
E2E_BASE=http://localhost:3000 npm run test:e2e
E2E_BASE=http://localhost:3000 node e2e/ingestion.mjs # needs worker + provider
# Hosted production builds require AUTH_MODE=basic, credentials, and HTTPS.
npm run eval                              # extraction quality on eval/fixtures
EVAL_DATABASE_URL=… npm run eval:matching -- dev   # matching quality (truncates that database)
```

## Layout

- `src/lib/domain`: PRD entities, the deterministic comparison engine, rule-based insights, CSV export
- `src/lib/demo/fixtures`: typed demo data, kept apart from the UI
- `src/lib/repository.ts`: data access seam for the demo workspaces
- `src/server`: database, upload validation, job queue, worker and the parse → extract → validate pipeline
- `eval/`: fixture corpus, hand-written expected results, scoring harness
- `src/lib/demo/store.ts`: review decisions and drafts, in `localStorage`
- `src/components/workspace`: the comparison workspace

Created in [T3 Code](https://t3.codes).
# supplier-int-rag
# supplier-int-rag
# supplier-int-rag
