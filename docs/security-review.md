# Security review handoff (M5.1.1)

This is the handoff for a **separate, independent security reviewer**. Everything below comes from the implementation team's own *internal engineering review*. **No independent security audit or penetration test has taken place.** Nothing in this repository claims otherwise. The first table under "Prepared for the reviewer" lists the claims an independent review should confirm or refute.

Scope: the web app (Next.js 16, route handlers in `src/app/api`), the worker, PostgreSQL 15 with RLS, local or S3 storage, and the Procurement Copilot with its model providers. Out of scope until deployment exists: cloud network configuration, the load balancer, the managed database and the bucket policy (they are documented in [deployment.md](deployment.md) but have not been built).

## Architecture in one page

```
browser ──HTTPS──► LB (overwrites X-Forwarded-For) ──► Next.js instances (stateless, ≥2)
                                                     │  pages: open fixture demo, no redirect
                                                     │  handle(): session → membership → role → CSRF origin → rate limit → runAsTenant(workspace)
                                                     ├─► PostgreSQL as login role ∈ si_app (NOBYPASSRLS, not owner)
                                                     │     tenant tables: RLS tenant_isolation on app.workspace_id (transaction-local)
                                                     │     control plane (auth_*, workspaces, workspace_members, workspace_invitations): no RLS, controlPlaneDb()
                                                     ├─► object storage: keys <workspaceId>/…, server-generated, downloads via authorized API
                                                     └─► model provider (Copilot only, if configured): tool results incl. untrusted document text
worker ──► SECURITY DEFINER claim functions (return id + workspace_id only) ──► runAsTenant(job.workspace_id)
operator ──► identity-admin.ts, storage-migrate.ts, restore-drill.sh as the owner role (outside the app)
```

Trust boundaries: browser ↔ app (session cookie, origin check), app ↔ database (role, RLS context), app ↔ model provider (data leaves the machine; the model's output is untrusted and only selects tools and fact ids), supplier documents ↔ everything (untrusted text, possible prompt injection), operator ↔ production (owner credentials).

Read with: [authentication.md](authentication.md), [tenancy.md](tenancy.md), [threat-model.md](threat-model.md), [copilot.md](copilot.md), [deployment.md](deployment.md), [operations.md](operations.md), [security-dependencies.md](security-dependencies.md).

## Internal review of the M5.1 residual risks (2026-12-16)

| # | Risk | Internal finding | Action in M5.1.1 | Left for the reviewer |
|---|---|---|---|---|
| 1 | Identity and membership tables outside RLS | `workspaces`, `workspace_members`, `workspace_invitations`, `auth_*` are reached only through `controlPlaneDb()` in `auth.ts`, `identity.ts`, `identity-admin.ts` and Better Auth. Tenant tables are never read through it. | None (by design, documented in tenancy.md). | Check every `controlPlaneDb()` use and Better Auth's organization endpoints for cross-workspace reads (list members, invitations, set-active). |
| 2 | Intra-workspace conversation ownership | RLS isolates workspaces, not users. Every conversation query filters by `owner_id`; a colleague's id is a 404 (tested in `copilot.test.ts`). | None. | Confirm that no route reads `copilot_messages` without the owner filter (grep `copilot_messages`/`messages` in `conversations.ts`). |
| 3 | SECURITY DEFINER worker functions | Four functions in `drizzle/0010`: `SET search_path = public, pg_temp`, `REVOKE ALL … FROM PUBLIC`, `GRANT EXECUTE … TO si_app`; they return only `(id, workspace_id)` or counts. | None. | Review the function bodies for injection or row leakage; confirm the owner role cannot be reached from the app. |
| 4 | Database connection pooling | Context is `set_config('app.workspace_id', …, true)` (transaction-local), tested with 40 concurrent requests on a pool of 2. postgres.js uses prepared statements by default. | None. | **Transaction-mode poolers are untested.** PgBouncer below 1.21 (or without `max_prepared_statements`) breaks prepared statements. Session mode or direct connections are safe for the context. Decide and test before deployment. |
| 5 | Membership revocation during active Copilot requests | **Demonstrable gap, fixed.** Membership was checked only when the request started. A running turn (up to the 120 s deadline) still streamed and stored its answer for a member removed meanwhile. | Membership is re-checked before a turn's answer is stored or sent (`conversations.ts`). Regression test `a member removed while a turn runs…` fails on the old code. | Tool progress events (tool names, timings, no data) can still reach the removed user until the turn ends. Long-lived SSE streams elsewhere: none. |
| 6 | Session and invitation security | Database sessions 7 days, `updateAge` 1 day, `__Secure-` prefixed `HttpOnly` `SameSite=Lax` cookie, origin check on writes, sign-in 5/min per IP (PostgreSQL-backed), invitation-only sign-up, invitations 7 days and email-bound. | None. | `AUTH_IP_HEADERS` must name only headers the LB overwrites (else the rate limit can be evaded by spoofing). No MFA, SSO or lockout beyond rate limits. Better Auth 1.7.29 is pinned: check its advisories. |
| 7 | Missing `script-src` CSP | The CSP had no `script-src` or `connect-src`, so an injected `<script src=…>` or a `fetch` to any origin was not blocked. | Production builds now send `script-src 'self' 'unsafe-inline'; connect-src 'self'`. External scripts and cross-origin connections (an exfiltration channel) are blocked. Checked in the smoke browser test; a violation fails its console check. | `'unsafe-inline'` remains because Next's inline bootstrap needs per-request nonces, which make every page dynamic. An inline-script XSS is therefore not stopped by the CSP. React escaping is the control; `src` contains no `dangerouslySetInnerHTML` (grep, 2026-12-16). A nonce-based policy is the upgrade. |
| 8 | Operator-assisted invitations and account recovery | No email provider. The owner or admin sends the invitation link themselves; `identity-admin reset-password` sets a password and revokes every session. | None. | The out-of-band channel and operator identity checks are a process, not code. Decide who may run `identity-admin` in production, how the requester is verified, and where that is logged (Better Auth keeps no membership history). |

Other items found during this cycle:

- **Removed-content disclosure.** Text rejected by verification was shown struck through, with its amounts. Unverified amounts therefore appeared in user-visible verification details. Now redacted before storage (`verify.ts redact`).
- **Cost ceilings** were checked only before a step, so a turn could exceed its ceiling (a resource-abuse and billing concern). Fixed: a call starts only if its worst case fits ([copilot.md](copilot.md)).

## Checklist for the independent reviewer

Authentication and sessions
- [ ] Sign-in, sign-out, session expiry and revocation (`identity.test.ts`); cookie flags on an HTTPS deployment, not only locally.
- [ ] CSRF: origin check on every state-changing route, including `/api/auth/*` and the Copilot SSE POST.
- [ ] Rate limits behind the real load balancer: is the client IP spoofable?
- [ ] Invitation acceptance bound to the invited email; expired, revoked and re-sent invitations; role escalation (admin inviting owner).
- [ ] `AUTH_MODE=dev` and Basic Auth refused in production builds (`auth.ts`, readiness).
- [ ] Operator reset path and its audit trail.

Tenant isolation
- [ ] RLS on every tenant table (`migrations.test.ts` asserts it); try a cross-workspace read, write and foreign-key reference as `si_app`.
- [ ] Every `controlPlaneDb()` call site.
- [ ] SECURITY DEFINER bodies, grants and `search_path`.
- [ ] Storage keys and the download route: a foreign document id must be indistinguishable from a missing one.
- [ ] Pooler mode in the target environment (item 4).

Authorization
- [ ] `can()` per role on every route (viewer/analyst/admin/owner), including exports and the Copilot.
- [ ] Conversation ownership inside a workspace; citation preview re-authorization.
- [ ] Revocation during long requests (item 5), including uploads and exports.

Copilot and model data flow
- [ ] Tools are read-only (`READ ONLY` snapshots); the eval fingerprints every non-conversation table (safety gate). Try a prompt or a document that asks for writes.
- [ ] Model-supplied ids and tenancy are refused (`enforceScope`). Model output never reaches HTML as markup.
- [ ] Prompt injection in supplier documents (`seed.ts INJECTION`, `copilot.test.ts`).
- [ ] What leaves the machine for an external provider (question, history, tool results incl. document passages); retention terms of the provider; `AI_COPILOT_PROVIDER` defaults.
- [ ] Financial answers: values are shown only when they match the question (`intent.ts`, [copilot.md](copilot.md#question-to-result-verification)). A reviewer may treat a misleading amount as an integrity issue.

Platform
- [ ] Security headers on the deployed origin (HSTS, CSP, frame-ancestors).
- [ ] Dependency audit ([security-dependencies.md](security-dependencies.md)): 0 high/critical at M5.1; re-run.
- [ ] Secrets: `AUTH_SECRET`, database and provider credentials, `OPS_TOKEN`; none in the repository.
- [ ] Logs: no document text, questions or answers (`copilot.turn` telemetry, `onRequestError`).
- [ ] Backup and restore drill on the real infrastructure.

## Prepared for the reviewer

| Claim (internal) | Evidence in the repository |
|---|---|
| The app role cannot bypass RLS | `tenancy.test.ts`, `/api/ready` check |
| Cross-tenant ids look like missing ids | `tenancy.test.ts`, `copilot.test.ts` |
| Copilot tools cannot write | `eval/copilot/run.ts` table fingerprints (CI gate), read-only snapshots in `tools.ts` |
| Displayed citations resolve in scope | CI gate `fabricatedCitations = 0` |
| No incorrect displayed amounts on the synthetic sets | CI gate `incorrectAuthoritativeAmounts = 0` (45 cases, scripted planner) |
| Removed members lose access, also mid-turn | `identity.test.ts`, `e2e/identity.mjs`, `copilot.test.ts` |

Access for the reviewer: a disposable environment built from `docker-compose.yml`, `npm run db:test:create` and the seeds (`eval/copilot/seed.ts`, `e2e/seed-*.ts`). No customer data exists in the repository or the seeds.
