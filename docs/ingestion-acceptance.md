# Milestone 1 acceptance — 2026-11-03

Verified locally against PostgreSQL and the real Ollama model `qwen3.5:9b-q4_K_M-jonas-16k`. No extraction responses were mocked in this flow. The fixtures contain fictional suppliers; the PDF and XLSX are actual uploaded binary documents.

## Browser → API → worker → database → browser

Project `3f4be1b5-fe7f-4e07-a425-3c57264e7b5b` was created through `/projects/new` and received the Czech PDF `elektro-novak-nabidka.pdf`, associated with Elektro Novák s.r.o. The browser observed queued/processing states. The model produced eight persisted line items.

The document view was checked for:

- The original CYKY-J 3x2,5 description and 1 850,00 CZK per 100 m.
- The decimal-safe derived 18,50 CZK per metre, labelled as calculated.
- Page/line source references and the original price text.
- The `na dotaz` price remaining missing and requiring review.
- Download of the original PDF through the authorized file route.

KabelShop CZ a.s.'s `kabelshop-cenik.xlsx` was then uploaded from the same project's existing Add offers dialog. It produced eight persisted items. Both suppliers' offers appeared in the project, and the document library labelled uploads separately from demo fixtures.

The scanned PDF failed with `ocr_required` and an explicit explanation. During the run an unfinished XLSX job was recovered after stopping its worker, without duplicating its result rows.

The web app and worker were stopped and restarted. A new production server used `AUTH_MODE=basic` against the same database and storage. A fresh authenticated browser loaded both offers and the PDF's eight line items. Separate API checks confirmed 401 for missing/incorrect credentials and 200 with `Cache-Control: private, no-store` for valid credentials.

## Reproduce

Configure `.env.local` using `.env.example`, migrate PostgreSQL, and start the development app and worker in separate terminals:

```sh
npm run db:migrate
npm run dev
npm run worker
E2E_BASE=http://localhost:3000 node e2e/ingestion.mjs
```

The acceptance script saves the project id in ignored `.data/e2e-project`. After restarting app and worker:

```sh
E2E_BASE=http://localhost:3000 node e2e/ingestion.mjs --verify
```

For a production build configured with Basic authentication, additionally supply `E2E_AUTH_USERNAME` and `E2E_AUTH_PASSWORD` through the environment. Never commit real credentials.

`--resume` reopens a previously created acceptance project at the PDF inspection step. This was used after correcting defects found during the first runs; uploads and model results remained real and persisted throughout.

## Other verification

- Lint and TypeScript: passed.
- Production build: passed.
- Unit and PostgreSQL integration tests: 49 passed, none skipped.
- Existing demo browser smoke suite: 34/34 passed.
- Supplier/document records browser suite: passed.
- Dialog safety, keyboard/focus, loading and persistence suite: passed.
- S3 signed-request round trip: passed against a local HTTP test server. A live hosted bucket and the Anthropic provider were not exercised.
- Shared memory preflight/verify: attempted, but the memory registry rejected this checkout because its origin changed. The registry was left untouched.

The extraction quality baseline is recorded separately in [evaluation-baseline.md](evaluation-baseline.md). Passing the UI acceptance checks does not establish that every extracted field is correct.
