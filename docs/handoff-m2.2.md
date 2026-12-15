# Handoff: Milestone 2.2 (Commercial Terms Intelligence & Document RAG Foundations)

Paste everything below the line into the next agent session, started in this repository.

---

You are continuing **Milestone 2.2: Commercial Terms Intelligence & Document RAG Foundations** in this repository (Next.js 16.4.6, PostgreSQL + pgvector, drizzle, `node --test`). The original brief still applies in full; this note records where the work stopped. Read `AGENTS.md` first. Next.js has breaking changes, so read `node_modules/next/dist/docs/` before writing any Next.js code. The shared agent-memory system is unavailable. Treat this file and `docs/` as the handoff.

## Hard rules (unchanged from the brief)
- Branch `feat/m2.2-commercial-terms-rag`, with no upstream. **Do not push, merge or deploy, make paid AI API calls, or send real supplier documents to external services** unless the user explicitly authorizes it.
- **Never migrate or write to the real Homebrew database `supplier_intelligence` (default port).** Do not delete `si_localcopy`, which holds a copy of real development data: document its location, purpose and privacy implications in `docs/database.md`. Preserve `.data/`. Use only the Docker databases on `127.0.0.1:54329` (user `si`, password `si-local-only`), which are marked disposable: `si_test`, `si_eval`, `si_e2e`.
- Standard CI must not depend on paid AI. Ollama and Qwen are for development only. Keep the provider abstraction and the separate workloads.
- Use logical commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Release gate status (checked 2026-12-13)
`origin/main` = 32688f4. PRs #1–#4, including M2.1, are merged, and CI on main succeeded. No integration gate is open. The branch's remote CI has not run because nothing is pushed: report it as a gate.

## Done (commits on this branch)
- `5e57626`: `src/lib/commercial/terms.ts` holds the taxonomy (20 types), scopes, bounded zod `Rule` union (no expressions) and flags. `src/lib/commercial/resolve.ts` holds `applyCommercialTerms` with policies P1–P7 (`commercial-terms@2026-12-13.1`). Engine changes support conflicting and pending-review unknowns, offer conditions and `mayLower`. Procurement eval: 25/25 cases and 235/235 checks, the same as M2.1.
- `b90fef5`: `src/server/documents/representation.ts` (docrep/chunk versions, tables with headers, key-value blocks, chunking that keeps rows and exceptions whole). `src/server/commercial/extract.ts` (deterministic rules with evidence and flags, including `instruction_like`). `src/server/commercial/model.ts` (optional model fallback: a cited segment and a verbatim quote are required, and values are re-read by code). New `commercial_terms` AI workload plus `commercialTermsClientFromEnv`. Wired into `processDocument`.
- `c28b4c3`: migration `0007_m22_commercial_terms_rag` plus rollback, with tables `commercial_terms`, `commercial_term_events` (append-only, bound to the proposal `basis` hash: an unchanged term keeps its review across reprocessing, a changed one becomes `changed`), `document_chunks` (generated `tsvector` on the folded text, identifiers, term types, refs, content hash) and `document_chunk_embeddings` (keyed by workspace, model and content hash), plus `documents.deleted_at`. `src/server/commercial/store.ts` provides `storeRunArtifacts` (called in `completeJob`), `loadTerms`, `termHistory` and `reviewTerm`. `src/lib/commercial/review.ts` provides `termReview`. `buildEngineInput` applies reviewed terms. Soft delete: `deleteDocument` and `DELETE /api/documents/[id]`, with deleted documents hidden from listings, duplicate checks, file download and offer terms.
- Verified: `tsc` passes, eslint is clean on the changed files, and `npm test` against `si_test` gives 169 tests: 165 pass, 4 skipped, 0 fail after the last fix. `si_test` is migrated to 0007.

## Remaining, in order
1. **Tests for what already exists:** an extractor unit test (Czech and English samples, explicit zero vs unknown, `vždy` → no threshold, an ambiguous `1.150 Kč`, an injection sentence flagged `instruction_like`), model validation tests through a mock client (fabricated segment or quote dropped, product scope without a row becomes category), a `termReview` unit test, and DB tests: reprocess carry-forward (same basis keeps the decision, changed basis gives `changed`), `reviewTerm` (409 on stale basis or run, correction validation, a note required for correct or reject, cross-workspace 404), the soft delete flow, and comparison input that contains the term facts.
2. **API and worker:** `POST /api/documents/[id]/terms` → `reviewTerm`. Add `terms` and `termHistory` to `getDocumentDetail`. In `worker.ts`, pass `termsProvider: commercialTermsClientFromEnv()` and, after `completeJob`, index chunk embeddings when an embedder is configured; on failure, log it (no text) and fall back to lexical search. Add a backfill CLI for existing runs that rebuilds the representation from `extraction_runs.parsed`, and never run it on the real database.
3. **`src/server/retrieval/documents.ts`:** `indexChunkEmbeddings` (distinct content hashes of current runs of non-deleted documents with no vector for the model key, batched, idempotent, telemetry without text), an index status function, and `searchChunks` with identifier, FTS (folded prefix tokens, OR, `ts_rank_cd`) and vector channels. Identifier hits come first, then RRF with k=60, matching `retrieval/products.ts`. Filters go inside SQL: workspace, `deleted_at is null`, current run of the latest version, plus project, supplier, document, version, kind, term type, review status and validity. Add `retrieveEvidence` (question → term types by a deterministic keyword map; returns approved facts, unreviewed terms, conflicts, passages and missing types) and context assembly (budget, dedupe, keep sections together, source ids, approved vs unreviewed, contradictions, an insufficient-evidence flag). No chat UI.
4. **UI:** a commercial terms section in the document view (`src/components/records/RealDocumentView`): evidence excerpt and locator, status, flags (show `instruction_like` prominently), approve, correct (value, scope or validity), reject with a note, reopen, history. The comparison view should show applied facts, conditions, conflicts and pending terms, explain why a supplier wins or loses, and link to the document. Keep the existing visual direction. Verify in a browser at desktop width and 390 px, with the keyboard and for accessibility.
5. **Evals:** `eval/commercial/` with dev and held-out sets, the held-out set written before the first run (numeric accuracy, precision and recall, scope, conditions, citation, unknown preservation, false approval, conflicts, procurement impact including cases where the winner changes). `eval/retrieval/` with a Czech and English corpus comparing lexical, semantic (local `qwen3-embedding:0.6b` via Ollama, development only) and hybrid search: R@K, P@K, MRR, nDCG, latency, isolation and stale exclusion. Prepare provider benchmark commands for OpenAI, Anthropic and Gemini that are opt-in and budget-limited, and do not run them. The real-data eval (300–500 lines) is **blocked** without authorized data: prepare the workflow, report the blocker, do not fabricate data.
6. **Docs and CI:** new `docs/commercial-terms.md` (taxonomy, rule representation, policies P1–P7, review workflow). Update `architecture`, `roadmap`, `rag-architecture`, `evaluation-strategy`, `database` (0007 and `si_localcopy`), `ai-infrastructure` (`AI_COMMERCIAL_TERMS_*`) and `.env.example`. Add CI steps for the new evals if they are deterministic.
7. **Final:** full `npm test`, lint, typecheck, `npm run build`, the smoke e2e, then the data preservation check against the baseline below. Write the final engineering report as the brief describes: implemented, verified, unverified, blocked and planned. Report M2.2 and retrieval completion separately, and list commit ids.

## Data preservation baseline (taken before any M2.2 change; compare at the end, read-only)
- Homebrew `supplier_intelligence` (no pgvector, migrations 0000–0003): `document_versions` 8, `documents` 8, `extracted_line_items` 76, `extracted_offers` 11, `extraction_runs` 12, `matching_events` 2, `matching_runs` 4, `processing_jobs` 12, `projects` 10, `review_events` 104, `suppliers` 6, `workspaces` 1. The md5 of `document_versions` is `0b1fb9748636634b2023f08480aebf7f`.
- `si_localcopy`: the same counts, and its M2 tables are empty. Docker `supplier_intelligence` is empty.
- `.data/` tree: 10 files, tree sha256 `b83e2d96087233f27a70c03c9517e8786b31c8fb4d6e91a3ffad35ebd029bdc8`.

## Useful commands
```
export TEST_DATABASE_URL=postgres://si:si-local-only@127.0.0.1:54329/si_test
DATABASE_URL=$TEST_DATABASE_URL node src/server/db/migrate.ts
npm test            # with TEST_DATABASE_URL
node --test src/lib/commercial/*.test.ts src/lib/procurement/*.test.ts
node eval/procurement/run.ts
npx tsc --noEmit -p . && npx eslint <paths>
```

## Known limitations so far
- Supplier products from a soft-deleted document stay in the matching catalog until the next sync.
- FTS uses the `simple` configuration with prefix matching, not Czech stemming.
- A lead time in business days is informational only, and the engine does not convert it.
- The `gt` threshold uses a 0.01 shortcut (commented in `resolve.ts`).
