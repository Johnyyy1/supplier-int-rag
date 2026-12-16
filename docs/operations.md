# Operations runbook (M5.1)

Prepared for a private pilot. Items marked **verified** were run locally on disposable infrastructure; nothing has run on production infrastructure. No numbers below are production measurements.

## Probes

| Endpoint | Meaning | Use |
| --- | --- | --- |
| `GET /api/health` | The process serves requests. No dependencies. | Liveness: restart on failure. |
| `GET /api/ready` | Database reachable; in production also: app role cannot bypass RLS, `AUTH_MODE=session`, `STORAGE_DRIVER=s3`. 503 with `problems` otherwise. | Readiness: route traffic only when 200. |
| `GET /api/ready` with `Authorization: Bearer $OPS_TOKEN` | Adds `queues.processing` and `queues.matching`: queued, running, failed in 24 h, oldest queued age (s). No tenant data. | Monitoring: alert on backlog and failures. |

Verified: both endpoints on the production build; readiness logic in `tenancy.test.ts`.

## Logs and error monitoring

All server logs are one JSON object per line. They carry ids, counts, timings and costs, never document text, questions, answers, passwords or tokens.

| Event | Source | Alert when |
| --- | --- | --- |
| `server.error` | `src/instrumentation.ts` (`onRequestError`): name, digest, method, path without query, route. Also POSTed to `ERROR_REPORT_URL` if set. | any, rate-based |
| `api.error` | unexpected errors in API handlers (path, method, code) | any |
| `job.failed`, `job.retry`, `document.embedding_failed` | worker | failures > baseline |
| `copilot.turn` | per answered turn: steps, tool calls, tokens, cost, latency, verification counts | cost or latency drift; `rejected` claims rising |
| `copilot.turn_error` | turn failed after acceptance | any |

Connect the platform's log drain to an error monitor. A vendor SDK was not added: the hook and JSON lines work with any log-based monitor.

## Database

- **Connections:** each instance opens up to 10 (postgres-js default). Watch `pg_stat_activity` count against the plan's limit; alert at 80 %.
- **Worker backlog:** `queues.processing.oldestQueuedSeconds` > 15 min or `queued` growing for 30 min → add a worker or look for a stuck job.
- **Failed jobs (dead letter):** failed jobs stay in `processing_jobs` with `status = 'failed'`, `last_error` and the document version's `error_code`; users see "Selhalo" and can reprocess. Transient errors back off and retry; permanent ones (e.g. `ocr_required`) fail at once. Stale `running` jobs (crashed worker, > 1.5 × `JOB_TIMEOUT_MS`) are re-queued by the next worker; stale matching runs after `MATCHING_STALE_SECONDS`.
- **Migrations:** run `npm run db:migrate` as the owner in the release step. Every migration has a rollback script, tested in `migrations.test.ts`; a populated M4 database upgrades to M5.1 with rows unchanged. Never run a rollback without a fresh backup: 0009/0010 rollbacks drop identity data and isolation.

## Backups and restore

- **Managed PostgreSQL:** enable point-in-time recovery (target: 7–14 days) and daily snapshots. The application cannot verify this; check it in the provider console.
- **Drill:** `scripts/restore-drill.sh <source-url>` dumps, restores into a new disposable database, compares every table's row count and content hash plus policies, functions, migrations and extensions, and drops the copy. **Verified 2026-12-16** on the disposable `si_e2e`: identical; the restored copy enforced RLS for the app role. Run it against a production restore (into a separate server) before the pilot and quarterly after.
- **Roles** are not in a database dump: recreate `si_app` and the login role on a new server first.

## Object storage

- Private bucket with versioning: a deleted or overwritten original can be restored from the previous version within the lifecycle window.
- Soft-deleted documents keep their originals (the app never deletes them on soft delete). Hard deletion for retention or customer requests is an operator task (planned, not implemented).
- **Recovery** after a storage incident: every `document_versions` row has `storage_key` and `sha256`; `storage-migrate.ts` in dry-run mode reports missing or mismatching objects.

### Storage migration

`node src/server/storage-migrate.ts --from-dir <dir>` (dry run) then with `--apply` and the S3 environment. It copies each original once, verifies the source and the copy against the upload sha256, skips objects already present, reports missing/mismatching/conflicting ones, and never touches the source. **Verified:** unit test (dry run writes nothing, copy, idempotent rerun, source unchanged) and a read-only dry run against the protected local database and `.data/uploads` on 2026-12-16: 8 of 8 originals present and matching, nothing written.

## Scheduled maintenance

Daily, as the owner role (identity tables) — not yet automated:

```sql
DELETE FROM auth_sessions WHERE expires_at < now() - interval '1 day';
DELETE FROM auth_verifications WHERE expires_at < now();
DELETE FROM auth_rate_limits WHERE last_request < (extract(epoch FROM now()) * 1000)::bigint - 86400000;
```

Expired invitations need no job: acceptance and sign-up check `expires_at`.

Expired Copilot leases are removed by the next request in that workspace; stale jobs by the workers. Also: rotate `OPS_TOKEN` and S3 credentials per policy; run `npm audit` weekly.

## Disaster recovery

| Scenario | Recovery | Objective (target, not measured) |
| --- | --- | --- |
| Web instance dies | Load balancer drops it; stateless | minutes |
| Worker dies mid-job | Job re-queued after the stale limit; another worker continues | < 30 min of delay |
| Copilot instance dies mid-answer | Lease expires (30 s); the user asks again; nothing half-stored | 30 s |
| Database lost or corrupted | PITR restore into a new instance, switch `DATABASE_URL`, run readiness | RPO ≤ 5 min (PITR), RTO ≤ 4 h |
| Bucket object deleted | Restore previous version | within lifecycle window |
| Region outage | Restore from cross-region backup (if configured) | not planned for the pilot |

## Single points of failure

PostgreSQL (one primary: queue, sessions, leases, rate limits and data all depend on it; use a managed high-availability option for production beyond the pilot), the object store, the AI provider for extraction fallbacks and Copilot (the scripted planner is not a substitute), and the operator for account recovery until email is integrated.

## Known scalability limits (from design, not load tests)

- Copilot: ≤ 6 running turns per workspace, ≤ 2 per user; each turn up to 120 s.
- Workers process one job at a time each; extraction of a 60-page PDF with a model can take minutes.
- Rate-limit and lease tables are hot rows under heavy load; fine at pilot scale (tens of users), not measured beyond.
- Retrieval is lexical by default; pgvector index sizes for real corpora are not measured.
