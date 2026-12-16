# Tenant isolation (M5.1)

Status: implemented and tested locally as the restricted role (`src/server/tenancy.test.ts`, `src/server/db/migrations.test.ts`). Defense in depth: the application still filters every query by the session's workspace, and PostgreSQL enforces the same boundary underneath.

## Model

- **Tenant = workspace.** Every tenant row has `workspace_id`. The session's workspace comes from the authenticated membership ([authentication.md](authentication.md)), never from the client or a model.
- **Role `si_app`** (migration 0010): `NOLOGIN`, `NOBYPASSRLS`, not the table owner, so row-level security applies to it. The web app and workers connect as a login role that is a member of `si_app`. The migration owner is not restricted (no `FORCE ROW LEVEL SECURITY`): it runs migrations, backups, operator tools and the four SECURITY DEFINER functions. **The app must never connect as the owner or a superuser**; `/api/ready` reports `database_role_bypasses_isolation` in production if it does.
- **Policy `tenant_isolation`** on 27 tables: `USING (workspace_id = app_workspace_id()) WITH CHECK (same)`, for `si_app` only. `app_workspace_id()` reads `current_setting('app.workspace_id', true)`. Unset means no rows and failed inserts: fail closed.
- **Composite tenant foreign keys** (40, named `<table>_<column>_tfk`): every foreign key between two tenant tables also matches `workspace_id`, against a unique `(workspace_id, id)` index on the parent. Foreign key checks bypass RLS, so without these a row could reference another workspace's row by a known id; with them that is impossible even for the owner role (tested: error 23503). 0010 refuses to apply if existing data already crosses workspaces.
- **Audit tables are insert-only** for `si_app`: `review_events`, `commercial_term_events`, `matching_events`, `offer_terms`, `procurement_comparisons`, `procurement_request_versions`.

## Transaction-scoped context (`src/server/db/client.ts`)

`runAsTenant(workspaceId, fn)` binds an AsyncLocalStorage scope. Inside it, `getDb()` returns a Drizzle instance whose client:

- wraps every standalone statement in `BEGIN; SELECT set_config('app.workspace_id', $1, true); …; COMMIT`;
- in explicit transactions sets the context right after Drizzle's own `SET TRANSACTION` (so `REPEATABLE READ` snapshots keep working) and keeps it through savepoints.

`set_config(…, true)` is transaction-local: a pooled connection never carries a workspace into the next request, also after a rollback (tested with a pool of 2 and 40 concurrent requests across two workspaces, plain, `REPEATABLE READ` and savepoints). A scope cannot be switched inside another scope (rejected), and a non-UUID workspace id is rejected before any query.

`handle()` runs every API request in the session's scope. Code paths that need several workspaces (workers, operator tools) cannot get there through `getDb()`:

| Path | Access |
| --- | --- |
| Job and matching workers | `app_claim_processing_job`, `app_claim_matching_run`, `app_stale_work` return only `(id, workspace_id)`; the job is then processed inside `runAsTenant(job.workspace_id)` (`worker.ts`, `jobs.ts`, `matching/jobs.ts`). |
| Readiness | `app_queue_stats()` returns counts and ages only. |
| Identity and membership | `controlPlaneDb()`: the unscoped pool, used only for `auth_*`, `workspaces`, `workspace_members`, `workspace_invitations`. |
| Operator tools | `identity-admin.ts`, `storage-migrate.ts`, `restore-drill.sh` run as the owner from an operator machine. |

## Not covered by row-level security

| Table(s) | Why | What protects them |
| --- | --- | --- |
| `workspaces` | The tenant registry itself; sessions and invitations need to look up workspaces before a scope exists. | Application code: only the session's workspace is ever read. |
| `workspace_members`, `workspace_invitations` | Control plane: resolving a session happens before the scope. | Better Auth's organization endpoints check the caller's membership and role; `membershipRole()` reads only (user, workspace) pairs from the session. |
| `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_rate_limits` | Global identity: a user can belong to several workspaces. | Only Better Auth and `auth.ts` touch them. |
| Conversation ownership (`copilot_conversations.owner_id`) | RLS isolates workspaces, not users within one. | Every conversation query filters by owner; a colleague's conversation id is a 404 (tested). |

So a bug in **application code that uses `controlPlaneDb()`** could read identity data across workspaces. That surface is small (identity.ts, auth.ts, identity-admin.ts) and reviewed; tenant business data is not reachable through it because tenant tables are only queried through `getDb()`. Supplier documents in object storage are outside the database: keys start with the workspace id and are only generated server-side (`storageKey()`), downloads go through the authorized API, and the bucket must deny public access.

## Negative tests (`src/server/tenancy.test.ts`, as the restricted role)

- The app role is neither superuser nor BYPASSRLS.
- Without a scope: zero rows in every tenant table, inserts fail (42501).
- In scope A: only A visible and writable; `WITH CHECK` refuses writing B's rows; a join across tables in scope A never returns B's rows.
- Reused pooled connections never keep a stale workspace, also after a rollback; 40 concurrent requests across A and B with plain, `REPEATABLE READ` and savepoint transactions see only their own rows.
- No tenant switch inside a scope.
- Audit tables are insert-only; a composite foreign key refuses a cross-workspace reference even for the owner.
- Worker functions return only ids, and processing runs inside the job's own workspace.
- Foreign ids look exactly like missing ids for documents, file downloads, review, reprocess, delete, comparisons, requests, conversations and citations; `listDocuments` with A's ids inside B's scope returns nothing.
- Background processing (upload → claim → run) works under RLS; workspace B sees nothing of A's job.
- Production readiness refuses a role that bypasses isolation.

`migrations.test.ts` additionally checks that every table with `workspace_id` has the policy, every tenant foreign key has its `_tfk` twin, and the audit tables lack UPDATE/DELETE for `si_app`. A new table without a policy fails that test.

## Revocation

Removing a member takes effect on the next request (membership is read every time), including their conversations, citations and source previews, which all go through the same `handle()` path. Deleting a workspace is disabled.
