# Document ingestion pipeline (Milestone 1)

Upload a real supplier document → parse it → extract structured purchasing data → validate → persist → show it with source provenance.

Synthetic demo data is untouched: fixtures still live in `src/lib/demo`, and browser-local drafts still work. Real data lives only in PostgreSQL and is always tied to UUID ids, which is how the UI tells the two apart ("Nahraný soubor" vs. "Ukázka").

## Flow

```
browser ── POST /api/documents (multipart, one file) ──▶ Next.js route
   │          size limit · extension → claimed format · magic bytes / zip directory must match
   │          private storage (S3-compatible bucket or owner-only file) · documents + document_versions + processing_jobs (one transaction)
   │          201 returned immediately, status "queued"
   │
   └─ polls GET /api/documents/:id every 2.5 s while active

worker (npm run worker, separate process, any number)
   claim job: UPDATE … FOR UPDATE SKIP LOCKED
   parsing     ─ parse/{pdf,xlsx,csv}.ts → ParsedDocument (rows + cells, each cell with a source locator)
   extracting  ─ 1 offer-level model call; line items from extract/table.ts when every column and row of the
                 table is explained, otherwise 1 model call per ≤35-row chunk; both return cell ids only
   validate    ─ validate.ts reads the cited cells, parses numbers/units/dates deterministically,
                 derives per-unit prices, checks qty × price = total, flags issues
   persist     ─ extraction_runs + extracted_offers + extracted_line_items + job "succeeded", one transaction
   status      ─ completed | needs_review | failed
```

Lifecycle of a document version: `uploaded → queued → parsing → extracting → completed | needs_review`, or `failed`. Timestamps for every step are stored on `document_versions`, and every run's parser, provider, model, prompt version, schema version and diagnostics (row count, chunks, item method, table-mapper version, timings, per-call AI telemetry) are stored on `extraction_runs`.

## Design decisions

**The model cites, code reads.** The extraction schema (`extract/schema.ts`) allows only a cell id or `null` per field. The model never writes a value. It can still cite the wrong cell or omit a row; grounding does not establish semantic correctness. Every value is read from the cited cell and parsed by `numbers.ts` and `units.ts`. A citation to a cell that does not exist is dropped and flagged. This gives every stored value a verifiable source by construction. It also cut extraction time on the CSV fixture from 150 s to 79 s with the local model, compared with having the model echo the text back.

**No arithmetic in the model.** Money is parsed into exact decimal strings (`parseNumber`). Arithmetic uses BigInt-scaled decimals (`mul`, `div`, `within`). Values are stored as `numeric(20,6)`. Derived values (`price_per_base_unit`, validity computed from "30 dní") are marked `kind: "derived"` with the formula in their evidence.

**Fact, derivation, inference and missing data are kept apart.** Each field's evidence has `kind`: `extracted` (the document says so), `derived` (we computed it), or `inferred` (taken from document-wide context, e.g. "Ceny bez DPH" applied to every line, or a line's MJ used as its price unit). Missing stays `null`. Unknown units (`role`), ambiguous numbers (`1.150`) and "na dotaz" prices are never turned into values. They become issues, and the item goes to `needs_review`.

**Queue on PostgreSQL.** The repository had no queue, and Postgres was already required, so no Redis or broker was added. A partial unique index allows one active job per version. Results commit atomically with job completion, so a retry cannot duplicate rows. Stale locks (worker crash or OOM) are reclaimed by lock age. Every write locks and checks the job attempt, so a resumed stale worker cannot alter or commit over a reclaimed attempt. Transient errors back off 30 s, then 2 min, up to 3 attempts. Permanent errors (scan, encrypted, malformed, too large) fail at once with a reason.

**Reprocessing keeps history.** "Zpracovat znovu" queues a new job. The new run becomes current only when it finishes, and older runs and their items stay in the database. A later failure does not hide the last good result.

**Node worker, no Python yet.** Text PDFs are parsed with pdf.js. Text runs are grouped into lines by baseline and split into cells at column gaps, and each cell keeps its page, line and bounding box. This recovers the generated table layouts in the corpus exactly (see `pipeline.test.ts`). A Docling sidecar would add better table structure on hard layouts, but also a second runtime and a model download. It plugs in behind `parseDocument()` when real documents need it.

## Code map

| Path | Role |
| --- | --- |
| `src/server/db/schema.ts`, `drizzle/` | Drizzle schema, generated migration, hand-written rollback in `drizzle/rollback/` |
| `src/server/records.ts` | Workspace-scoped data access: projects, suppliers, upload, list, detail, reprocess, download |
| `src/server/jobs.ts`, `src/server/worker.ts` | Queue (claim, stage, complete, retry, fail, recover) and the worker loop |
| `src/server/pipeline/parse/` | `ParsedDocument` intermediate representation; PDF, XLSX, CSV parsers; signatures; limits |
| `src/server/pipeline/extract/` | Versioned schema and prompts, chunking, deterministic table mapper (`table.ts`) |
| `src/server/ai/` | Provider-neutral model client (Ollama, OpenAI, Anthropic, Gemini), retries, fallback, telemetry, cost. See [ai-infrastructure.md](ai-infrastructure.md) |
| `src/server/pipeline/validate.ts` | Citation grounding, normalization, consistency checks, review status |
| `src/server/pipeline/process.ts` | parse → extract → validate for one file, with no I/O; shared by worker and eval |
| `src/app/api/**` | Route handlers; `src/server/http.ts` wraps auth, origin check and error mapping |
| `src/lib/uploads.ts` | Client types, fetch helpers, polling hook |
| `src/components/records/real-document-view.tsx`, `src/components/workspace/real-project-view.tsx` | Detail screens for real data |

## Configuration

Put these in `.env.local` (loaded by Next.js and by `npm run worker` / `npm run eval`):

| Variable | Required | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string. Without it the APIs answer 503 and the UI keeps its demo-only behavior. |
| `AUTH_MODE` | yes | `dev` = local workspace, disabled in production. `basic` = authenticated single workspace (see below). |
| `AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_WORKSPACE_ID` | for `basic` | Browser HTTP Basic credentials (password ≥16 characters) and workspace UUID. Serve over HTTPS. Never use development credentials on a hosted instance. |
| `STORAGE_DRIVER` | no | `local` (default) or `s3`. Web app and worker must use the same driver and configuration. |
| `STORAGE_DIR` | local | Private directory for originals, default `.data/uploads`. Must be shared by web app and worker. |
| `S3_BUCKET`, `AWS_REGION` | S3 | Existing private bucket and region. Enable public access blocking and encryption on the bucket. |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | S3-compatible | Custom endpoint and optional `true` path-style access (e.g. MinIO). |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 | SDK credential chain also supports workload roles. Grant only object read/write/delete on the bucket. |
| `AI_EXTRACTION_PROVIDER`, `AI_EXTRACTION_MODEL` | worker | `ollama`, `openai`, `anthropic` or `gemini`. Commercial providers need an explicit model. Fallback, timeout, attempts, effort, credentials and pricing: [ai-infrastructure.md](ai-infrastructure.md#workloads-and-configuration). The Milestone 1 names `EXTRACTION_PROVIDER`, `OLLAMA_MODEL`, `ANTHROPIC_MODEL` still work. |
| `OLLAMA_URL` | for `ollama` | Default `http://127.0.0.1:11434`; development model default `qwen3.5:9b`. |
| `JOB_TIMEOUT_MS`, `WORKER_POLL_MS`, `DATABASE_POOL_SIZE` | no | Defaults 20 min, 2 s, 5. |
| `TEST_DATABASE_URL` | tests | Disposable, migrated database for `src/server/ingestion.test.ts` (it is truncated). |

Setup:

```sh
createdb supplier_intelligence
npm run db:migrate
npm run dev          # web app
npm run worker       # in a second terminal
```

Rollback: `psql "$DATABASE_URL" -f drizzle/rollback/0000_ingestion_pipeline.down.sql` drops only the tables this migration created.

## Where document content goes

- **Original file:** a private S3 bucket or the storage directory, readable only by the server user (`0600`). It is served only through `GET /api/documents/:id/file` after the workspace check, as an attachment with `nosniff`.
- **Parsed text:** PostgreSQL (`extraction_runs.parsed`), so each run is reproducible and auditable.
- **LLM provider:** the parsed rows (cell text with ids), never the binary file. When the table mapper recognizes the line-item table, only the rows needed for the offer header are sent. With Ollama on a loopback `OLLAMA_URL`, model processing stays on the machine. A remote Ollama endpoint or a commercial provider receives the parsed text. Fallback to a different external provider requires `AI_ALLOW_EXTERNAL_FALLBACK=true`. Each run records the data boundary of every call.
- **Logs:** ids, status codes, counts and timings only. Neither the worker nor the API logs document text.
- **Temporary files:** none. Parsing runs on in-memory buffers.

## Security and limits

- Every query filters on the session's `workspace_id`, and records from another workspace return 404 (covered by `ingestion.test.ts`).
- Writes with a foreign `Origin` header are rejected. Storage keys are built from UUIDs only, so filenames cannot escape the storage root.
- Limits (`parse/limits.ts`): 25 MB per file, 60 PDF pages, 3,000 rows, 120 columns, 200 MB inflated XLSX, 5,000 zip entries. The XLSX central directory is checked before inflating. The worker runs with a 1.5 GB heap cap and a per-job timeout.
- Accepted formats are verified by content: `%PDF-` header, a zip containing `xl/workbook.xml`, and text without NUL bytes for CSV. The browser MIME type is ignored.

## Evaluation

`npm run eval` runs the real pipeline over `eval/fixtures/` and scores it against `eval/expected.json`, which was written by hand from the source data and never from model output. `eval/fixtures/generate.mjs` documents how the corpus was produced: a two-page Czech PDF with a price per 100 m and a price "na dotaz", an XLSX with typed numbers, a VAT formula column, an unknown unit and a hidden sheet, a Windows-1250 semicolon CSV with an ambiguous `1.150` and an empty price, a scanned PDF and a non-PDF with a `.pdf` extension. Results are in `eval/results/`, and the baseline is in [evaluation-baseline.md](evaluation-baseline.md).

See [ingestion-acceptance.md](ingestion-acceptance.md) for the executed browser and restart checks.

## Known limitations

1. **Single-workspace authentication.** `AUTH_MODE=basic` protects every API read, write and download with configured credentials. This supports a small self-hosted installation over HTTPS. There is no signup, account management, membership or session revocation UI; use an identity provider before multi-tenant commercial deployment. `AUTH_MODE=dev` is disabled in production.
2. **Storage deployment.** Local storage needs a shared disk. The S3 driver supports multiple hosts and is covered by signed-request round-trip tests against a local HTTP server; a live bucket has not been verified in this environment. Keep driver settings stable for an existing dataset; changing drivers requires copying originals under their existing keys.
3. **No OCR.** Scanned PDFs fail with `ocr_required`.
4. **Layout heuristics.** The PDF table reconstruction handles cleanly generated tables. Rotated text, multi-line cells and borderless dense layouts may merge or split cells. Docling is the planned upgrade.
5. **Throughput on unrecognized layouts.** Recognized tables (one header row with known column names, every cell explained) are read deterministically, and only the offer header uses a model. Other layouts fall back to one model call per ~35 rows; on local development hardware a 9B model needs about a minute per chunk.
6. **XLSX formulas** use Excel's cached results (flagged as a warning). Nothing is recalculated.
7. **No manual corrections yet.** Review states are shown but not editable. Real suppliers are not yet listed on `/suppliers`, and the sidebar shows only demo projects and drafts.
8. **Commercial providers are not verified live.** OpenAI, Anthropic and Gemini adapters are covered by contract tests against documented request/response shapes. No paid call was made. The verified path is Ollama.

## Repository inspection before implementation

The existing app was a Next.js 16 App Router demo with TypeScript, shadcn components, typed synthetic suppliers/projects/offers, localStorage drafts, and deterministic comparison calculations. It had no database client, migrations, authentication, upload API, object storage, queue, extraction provider, or processing worker. `/documents`, `/suppliers`, and `/projects` read demo records. The existing dialogs and comparison engine were kept; UUID-backed projects/documents now use the new API. No pre-existing deployment configuration required serverless execution.

Deploy web and worker as separate long-running Node processes with PostgreSQL. Use S3 for separate hosts, HTTPS and `AUTH_MODE=basic` for single-workspace hosted use. This worker cannot run as an ordinary short-lived serverless request. Next milestone: identity-provider sessions and memberships, human correction workflow, then product matching against the benchmark.
