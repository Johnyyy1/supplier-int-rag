# Threat model (M5.1)

Scope: the web app, workers, PostgreSQL, object storage and AI providers as deployed per [deployment.md](deployment.md). Reviewed 2026-12-16 against the code on `feat/m5.1-production-readiness`. Not reviewed by an independent security tester (release gate).

## Assets

1. Supplier documents (originals, extracted text, chunks): customer-confidential, may contain prices and contract terms.
2. Derived commercial data: offers, line items, terms, comparisons, exports, Copilot answers.
3. Identities: password hashes, sessions, memberships.
4. Integrity of decisions: review approvals, matching decisions, comparison snapshots (audit trail).
5. Budgets: AI provider spend.

## Actors and trust boundaries

| Actor | Trust |
| --- | --- |
| Anonymous internet | none |
| Member of workspace A (viewer/analyst/admin/owner) | their role, in A only |
| Member of A trying to reach workspace B | must see nothing of B |
| Removed member with an old session | none |
| Supplier document content (PDF/XLSX/CSV text) | **untrusted data**, also when it contains instructions |
| Language model output | untrusted: proposals only, verified before display |
| Operator with owner database credentials | trusted, audited by platform logs only |

## Threats and controls

| # | Threat | Control | Status |
| --- | --- | --- | --- |
| T1 | Unauthenticated access to data | Every API route goes through `handle()`; session required in `session` mode; `dev` mode refused in production builds; `basic` refused in production | Implemented, tested |
| T2 | Session theft / fixation | HttpOnly, Secure (non-local), SameSite=Lax cookies; DB sessions with expiry and revocation; new session on sign-in | Implemented, tested (expiry, sign-out, forged cookie) |
| T3 | Credential stuffing / brute force | Sign-in 5/min per IP in PostgreSQL; invitation-only sign-up; 12+ char passwords; scrypt | Implemented, tested. **Depends on `AUTH_IP_HEADERS` matching the proxy**; no per-account lockout, no MFA |
| T4 | CSRF | Better Auth origin check; our cross-site write refusal (Sec-Fetch-Site / Origin vs `APP_URL`); SameSite=Lax; JSON bodies | Implemented, tested (cross-origin sign-in, cross-origin Copilot POST) |
| T5 | Cross-tenant read/write by id (IDOR) | Membership-derived workspace; app-level filters with identical 404s; RLS; composite tenant FKs | Implemented, tested as restricted role ([tenancy.md](tenancy.md)) |
| T6 | Privilege escalation inside a workspace | Role check per route (`read`/`write`); Better Auth role rules for members (analyst cannot invite, admin cannot create owners) | Implemented, tested |
| T7 | Revoked member keeps access | Membership read on every request | Implemented, tested (API and browser) |
| T8 | Prompt injection in supplier documents | Document text is passed as quoted data; tools are read-only; tenancy comes from the session, never from tool arguments; answers pass verification (grounded numbers, resolvable citations) | Implemented; scripted and Qwen evals refuse the injected request. Not measured on commercial models |
| T9 | Model invents amounts or citations | Deterministic engine computes totals; verification removes ungrounded numbers and unresolved citations; failures shown as failed, never as unverified text | Implemented, tested. **Relevance of a grounded number to the question is not verified** (see Copilot analysis) |
| T10 | Malicious uploads (zip bomb, polyglot, oversized) | Extension + magic-byte check, MIME ignored; 25 MB; XLSX inflated ≤ 200 MB and ≤ 5,000 entries; PDF ≤ 60 pages; rows/columns/cell caps; parsing in workers, not the web process | Implemented (M1–M2 tests). No antivirus scan |
| T11 | Public exposure of originals | Keys generated from ids only; private bucket (S3 `IfNoneMatch`, no ACL); downloads through the authorized API as `attachment` + `nosniff` | Implemented. **Bucket policy and encryption are deployment configuration** (checklist in deployment.md) |
| T12 | Formula injection in exports | No formulas written; leading `= + - @ tab CR` prefixed | Implemented, tested |
| T13 | XSS | React escaping; no `dangerouslySetInnerHTML` in app code; CSP `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`; nosniff | Partial: production adds `script-src 'self' 'unsafe-inline'; connect-src 'self'` (M5.1.1: no external scripts, no cross-origin exfiltration). Inline scripts stay allowed until a nonce-based policy (would make every page dynamic) |
| T14 | Clickjacking | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | Implemented, checked on the production build |
| T15 | Resource exhaustion by a tenant | Per-user limits for upload, Copilot, retrieval, procurement, export; ≤ 50 queued jobs per workspace; Copilot ≤ 2 running turns per user, 6 per workspace, per-turn token/cost/time ceilings | Implemented, tested. No global request rate limit: put the platform's WAF/rate limiting in front |
| T16 | Duplicate or runaway AI spend | Copilot request keys replay instead of re-inferring; per-turn cost ceiling refuses unpriced external models; benchmark ledger with aggregate budget and 30-day price freshness | Implemented, tested. Production spend alerts depend on the provider's console |
| T17 | Data sent to external AI providers without agreement | External providers need explicit configuration; external fallback needs `AI_ALLOW_EXTERNAL_FALLBACK`; paid evaluations need `--allow-external` | Implemented. **Data-processing agreements are a release gate** |
| T18 | Secrets or customer text in logs | Structured logs with ids, counts, timings and costs; Copilot telemetry asserts no question/answer text; error hook logs no message, query or headers | Implemented; Copilot logging tested |
| T19 | Stale worker overwrites newer results | Job attempts fenced (M1); Copilot lease token fences commits | Implemented, tested (killed holder, stolen lease) |
| T20 | Tampering with audit history | Insert-only grants on audit tables for the app role | Implemented, tested |
| T21 | Supply chain | Lockfile, pinned auth library, `npm audit` in CI fails on high/critical; moderates analyzed by reachability ([security-dependencies.md](security-dependencies.md)) | Implemented; 11 moderate, none reachable with untrusted input |
| T22 | Open redirect after sign-in | `safeNext()` allows only same-site relative paths | Implemented |
| T23 | Operator misconfiguration (`APP_ENV=local`, superuser DSN, local storage, Basic Auth in production) | `/api/ready` refuses production readiness for bypassing DB role, non-session auth and non-S3 storage; auth refuses http `APP_URL` or a short secret outside local | Implemented, tested. `APP_ENV=local` on a public host is not detectable by the app: deployment checklist |

## Residual risks (accepted for a private pilot only with these noted)

- No MFA, SSO, email verification or self-service reset; operator-assisted recovery.
- Identity tables are protected by application code, not RLS ([tenancy.md](tenancy.md#not-covered-by-row-level-security)).
- `script-src` allows inline scripts (no nonces); external scripts and cross-origin connections are blocked in production (M5.1.1).
- Independent review not done: see [security-review.md](security-review.md) for the handoff and checklist.
- Commercial model behavior on injection and abstention is unmeasured.
- No independent penetration test.
