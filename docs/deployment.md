# Deployment architecture (prepared, not deployed)

Minimal production shape for a private pilot. Nothing here has been deployed; no provider accounts were created. Choose concrete vendors when the pilot is approved; every component below has several equivalent managed offerings.

```
                 HTTPS (TLS at the load balancer, HSTS)
 browser ──────────────▶ load balancer / WAF (overwrites X-Forwarded-For, request size limit)
                              │
                      ┌───────▼────────┐        ┌──────────────────┐
                      │ web (Next.js)  │◀──────▶│ PostgreSQL 15+   │  managed, pgvector + pg_trgm,
                      │ `npm start`    │        │ PITR backups     │  private network only
                      │ ×2 instances   │        └────────▲─────────┘
                      └───────┬────────┘                 │
                              │ private S3 API           │
                      ┌───────▼────────┐        ┌────────┴─────────┐
                      │ object storage │◀──────▶│ worker            │  `npm run worker`
                      │ private bucket │        │ ×1–2 instances    │  extraction, matching, indexing
                      └────────────────┘        └────────┬─────────┘
                                                         │ HTTPS
                                                 AI providers (approved only)
```

| Component | Requirement | Notes |
| --- | --- | --- |
| Web | Node 24, `npm ci && npm run build && npm start`, ≥ 2 instances behind the load balancer | Stateless: sessions, rate limits and Copilot leases are in PostgreSQL. Health `/api/health`, readiness `/api/ready`. |
| Worker | Same image, `npm run worker`, 1–2 instances, ~2 GB memory | Claims jobs with `SKIP LOCKED`; recovers stale jobs; SIGTERM finishes the current job. |
| Release step | `npm run db:migrate` as the **owner** role, once per release, before new instances start | Migrations are additive and checked; the app role cannot run them. Back up first (PITR covers it on managed hosts). |
| PostgreSQL | 15+, `vector` and `pg_trgm` allow-listed, point-in-time recovery, encrypted at rest, private networking | App and worker connect as a login role in `si_app` (see [database.md](database.md#application-role)). Connection count = instances × pool size (postgres-js default 10); size the plan accordingly. Tenant context and advisory locks are transaction-scoped, so a pooler in session mode behaves like direct connections. Transaction-mode pooling is **not tested** (postgres-js uses prepared statements). |
| Object storage | S3-compatible, private bucket, Block Public Access on, default encryption, versioning on, EU region for Czech customers | `STORAGE_DRIVER=s3`, `S3_BUCKET`, `AWS_REGION`, credentials scoped to that bucket (Get/Put/Delete object only). |
| Email | Transactional provider with DKIM/SPF | **Not integrated yet** (release gate): invitations and resets are operator-assisted. |
| Secrets | Platform secret store; never in the image or the repo | `AUTH_SECRET`, `DATABASE_URL` (app role), owner DSN for the release step, S3 credentials, provider API keys, `OPS_TOKEN`. |
| Error monitoring | Log drain with alerting; optionally `ERROR_REPORT_URL` | Structured JSON lines: `server.error`, `api.error`, `job.*`, `copilot.turn`, `copilot.turn_error`. |
| Scheduled maintenance | Daily job with the app role or owner | See [operations.md](operations.md#scheduled-maintenance). |

No Kubernetes, no service mesh, no separate vector database, no queue broker: PostgreSQL is the queue, lock manager, rate limiter and vector store.

## Required environment (production)

```
NODE_ENV=production
APP_ENV=production
APP_URL=https://<host>
AUTH_MODE=session
AUTH_SECRET=<32+ random characters>
AUTH_IP_HEADERS=<the header your load balancer overwrites, e.g. x-forwarded-for>
DATABASE_URL=postgres://<app login role>@<host>/<db>?sslmode=require
STORAGE_DRIVER=s3
S3_BUCKET=… AWS_REGION=… (credentials from the platform)
OPS_TOKEN=<32+ random characters>
AI_* per approved provider (docs/ai-infrastructure.md), AI_PRICING_JSON with verifiedAt for external models
```

## Pre-launch checklist

- [ ] `/api/ready` returns `{"ready": true}` in production (checks the role, auth mode and storage driver).
- [ ] `APP_ENV=production` and `NODE_ENV=production` on every instance.
- [ ] The app's database role is not the owner, has no SUPERUSER or BYPASSRLS.
- [ ] Bucket: public access blocked, encryption on, versioning on, lifecycle rule for noncurrent versions (e.g. 30 days), access logs on.
- [ ] Load balancer overwrites (does not append to) `X-Forwarded-For`, or `AUTH_IP_HEADERS` names a header it sets.
- [ ] TLS only; HTTP redirects to HTTPS.
- [ ] Backups: PITR enabled and a restore drill done on the real provider ([operations.md](operations.md#backups-and-restore)).
- [ ] Data-processing agreements for every configured AI provider.
- [ ] Remote CI green on the release commit.
- [ ] Storage migration of any pre-existing local originals verified ([operations.md](operations.md#storage-migration)).
