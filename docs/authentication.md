# Authentication and authorization (M5.1)

Status: implemented and tested locally (unit, integration and browser tests). Not deployed. No email provider is configured, so password reset and invitations are operator-assisted (see [Account recovery](#account-recovery)).

## Modes

`AUTH_MODE` selects one of three modes (`src/server/auth.ts`):

| Mode | Use | Guard |
| --- | --- | --- |
| `session` (default) | Every deployment. Accounts, sessions, workspaces, roles. | Outside `APP_ENV=local` it needs an `https://` `APP_URL` and an `AUTH_SECRET` of at least 32 characters, or the server refuses to start auth. |
| `dev` | Local development without sign-in. Everything runs as the owner of the fixed dev workspace. | Refused unless `APP_ENV` is `local` **and** `NODE_ENV` is not `production`. A production build cannot use it. |
| `basic` | Private previews only: one shared credential, one workspace, owner role. | Refused when `APP_ENV=production`; `/api/ready` reports `auth_config`. |

`APP_ENV` is `local`, `preview` or `production`. A production build without `APP_ENV` counts as production. Setting `APP_ENV=local` on a public deployment would disable secure cookies and the https check: never do that (the CI browser tests do it only because they run over plain http on localhost).

## Identity: Better Auth

[Better Auth](https://www.better-auth.com/) 1.7.29, pinned exactly (`src/server/identity.ts`), with the Drizzle adapter on our own tables (`auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_rate_limits`). The handler is mounted at `/api/auth/*` and answers 404 unless the mode is `session`.

| Concern | Implementation |
| --- | --- |
| Credentials | Email and password. 12–128 characters (`AUTH_MIN_PASSWORD_LENGTH`). Stored as scrypt `salt:hash` (test asserts no plain text). |
| Sessions | Database sessions, opaque token in an HttpOnly cookie `si.session_token` (`__Secure-` prefix and `Secure` outside local), SameSite=Lax. 7 days (`AUTH_SESSION_DAYS`), refreshed daily. A forged or expired cookie is unauthenticated (tested). |
| Revocation | Sign-out deletes the session. Password reset revokes all sessions of the user. Removing a membership revokes access to that workspace on the next request, because every API request re-reads the membership row. |
| CSRF | Better Auth checks `Origin` against `trustedOrigins` (`APP_URL`) for its endpoints. Our API refuses cross-site writes (`Sec-Fetch-Site: cross-site`, or an `Origin` whose host differs from `APP_URL`/`Host`) with 403. Cookies are SameSite=Lax. Forms submit with `POST` (a submit before hydration cannot put a password into the URL). |
| Rate limits | Better Auth's limiter, stored in PostgreSQL (shared across instances): sign-in 5/min per IP (`AUTH_SIGNIN_PER_MINUTE`), sign-up 10/h, password reset 5/h, invitations 50/h, everything else 100/min. `AUTH_RATE_LIMIT=off` only works outside production. The client IP comes from `AUTH_IP_HEADERS` (default `x-forwarded-for`): **only list headers the load balancer overwrites**, or clients can spoof their IP and evade the limit. |
| Sign-up | Invitation-only: an account can be created only for an email with a pending, unexpired invitation. `AUTH_SIGNUP=open` is ignored in production. |
| Workspace creation | Only the operator CLI creates workspaces (`AUTH_ALLOW_WORKSPACE_CREATION` defaults to false). Workspace deletion is disabled. |
| Secrets | `AUTH_SECRET` signs cookies and must come from the platform's secret store. Rotating it signs everyone out. |
| Telemetry | Better Auth telemetry disabled. |

## Workspaces, memberships, invitations

A Better Auth *organization* is our *workspace*: the same table and the same id, so existing tenant data needs no migration (0009 gives existing workspaces `slug = id`). `workspace_members` holds one row per user and workspace with a role; `workspace_invitations` holds pending invitations (7 days, `AUTH_INVITATION_DAYS`; re-inviting cancels the earlier one; 50 members per workspace).

A new session opens the user's first workspace. Switching is explicit (`/api/auth/organization/set-active`) and also checked against the membership on every request. The UI has no switcher yet because pilots have one workspace per customer.

## Roles

| Role | App permissions (`can()` in `auth.ts`) | Membership management (Better Auth) |
| --- | --- | --- |
| `owner` | read, write, admin | everything, including other owners |
| `admin` | read, write, admin | invite, remove and change members except owners |
| `analyst` | read, write: upload, review, match, terms, requests, comparisons, export, Copilot | none |
| `viewer` | read: lists, details, downloads, exports, Copilot questions | none |

The requested "reviewer" role was folded into `analyst`: review, matching and comparisons are one workflow for a pilot team, and a separate role would need per-action rules nobody has asked for yet.

`handle()` (`src/server/http.ts`) requires `read` for GET and `write` for other methods unless a route declares otherwise. The Copilot is read-only, so its POST routes declare `access: "read"`: a viewer may ask questions, and its tools never write.

## Server-side authorization path

1. `handle()` checks cross-site writes, resolves the session (cookie → session → active workspace → **current membership row**), checks the role against the route's access level and the route's rate limit.
2. The handler runs inside `runAsTenant(session.workspaceId)`: every query runs in a transaction with `app.workspace_id` set, and PostgreSQL row-level security restricts it to that workspace ([tenancy.md](tenancy.md)).
3. Application code still filters by `session.workspaceId` and returns the same 404 for foreign and missing ids.

The workspace id never comes from the request body, a URL parameter or the model; a body with `workspaceId` is rejected by the strict input schemas (tested in `e2e/copilot.mjs`).

## Account recovery

No transactional email provider is configured (release gate). Until then:

- **Password reset:** the workspace owner asks the operator, who runs `node src/server/identity-admin.ts reset-password --email … [--password-env VAR]`. It sets a new password (generated and printed once if no variable is given) and revokes all sessions. Locally, `EMAIL_DRIVER=log` enables the self-service reset link in the server log.
- **Invitations:** an owner or admin creates the invitation in Settings and sends the link through their own channel. The link only works for the invited email.

## Operator CLI

```sh
node src/server/identity-admin.ts create-workspace --name "Acme s.r.o." --email owner@acme.example --owner-name "Jana Nováková" [--workspace-id <uuid>] [--password-env VAR]
node src/server/identity-admin.ts reset-password --email user@acme.example [--password-env VAR]
```

`--workspace-id` adopts an existing workspace (data uploaded before M5.1, or the dev workspace in CI). Runs with owner database credentials from an operator machine.

## Tests

- `src/server/auth.test.ts`: modes and their refusals, Basic Auth, role matrix, limit parsing.
- `src/server/identity.test.ts` (through the real handler and database): owner sign-in and role, forged cookie, invitation-only sign-up, invitation acceptance, role limits on inviting (analyst 403, admin cannot invite an owner, unknown role 400), removal revokes immediately, sign-out and expiry, cross-origin sign-in 403, sign-in rate limit per IP, operator reset revokes sessions, scrypt storage.
- `e2e/identity.mjs` (browser, production build): redirect to sign-in, wrong password message, sign-in, invite, accept as a new account, member removal → 403, sign-out → 401.

## Not done

- Email delivery (verification, reset, invitation mails), MFA, SSO/SAML, account lockout beyond rate limiting, audit log of membership changes (Better Auth keeps no history; the membership table shows only the current state), a workspace switcher, self-service account deletion.
