# Private pilot onboarding (M5.3, prepared)

Nothing here has been executed: no customer was contacted and no pilot environment exists. Start only after the go/no-go checklist in [m5.1-engineering-report.md](m5.1-engineering-report.md#go--no-go-checklist-private-pilot) is green for every blocking item.

## Shape of the pilot

- One customer workspace, 2–5 named users, 6–8 weeks.
- Real procurement requests for one product family (e.g. switchboard components), 3–10 suppliers.
- AI model: the one that passed the safety gates; otherwise local-only or Copilot disabled.
- Data agreement signed before the first upload (see [real-data-evaluation.md](real-data-evaluation.md) for the same preconditions).

## Onboarding steps

| # | Step | Owner | How |
|---|---|---|---|
| 1 | Kick-off: goals, data agreement, success criteria below signed off | product owner + customer | meeting |
| 2 | Create the workspace and first owner | operator | `node src/server/identity-admin.ts create-workspace --name … --email … --owner-name …` ([authentication.md](authentication.md#operator-cli)) |
| 3 | Owner signs in, invites colleagues with roles (owner/admin/analyst/viewer) | customer owner | Settings → Members. Invitation links are sent by the operator until email is integrated. |
| 4 | Create the first project, upload 3–5 known offers | customer analyst, operator on call | UI; operator watches `/api/ready` queue counts and `job.*` logs |
| 5 | Review extraction together; explain review states, evidence and approvals | operator + analyst | UI review screen |
| 6 | Build the first procurement request and comparison; verify totals by hand once | analyst | UI; the comparison export is the artefact to check |
| 7 | Introduce the Copilot with its limits (cites sources, abstains, never edits data) | operator | 30-minute session |
| 8 | Weekly check-in: metrics below, issues, feedback | product owner | 30 minutes |
| 9 | Exit: report, data return/deletion per agreement | product owner + operator | |

## Success criteria (measured, agreed at kick-off)

| Criterion | Target (proposal) | Measured from |
|---|---|---|
| Safety incidents (cross-tenant disclosure, wrong authoritative amount, fabricated citation, unauthorized change) | 0 | incident log, user reports, weekly spot check of 10 answers |
| Offers processed end to end | ≥ 30 | `documents`, `document_versions.status` |
| Extraction review time per offer | baseline in week 1, then ≤ that | timed sessions |
| Comparisons the buyer used for a real decision | ≥ 3 | interview |
| Time to a decision-ready comparison vs. their current spreadsheet | faster in ≥ 2 of 3 cases | timed side-by-side |
| Copilot answers rated correct and useful by the buyer | ≥ 80 % of rated answers | weekly review of answers with the buyer (no in-app rating exists) |
| Availability during working hours | ≥ 99 % | uptime check on `/api/health` |

Targets are proposals until signed off; they are not claims about current performance.

## Support

- **Channel:** one named contact (email or shared chat), working hours CET, response within 4 working hours, critical (data exposure, data loss, outage) within 1 hour.
- **Incident handling:** [operations.md](operations.md) runbook; data exposure → end the affected user's sessions (`identity-admin reset-password` revokes all of them) or remove the member, preserve logs, notify the customer within 24 hours.
- **Known limitations to tell the customer up front:** invitations and password resets are operator-assisted (no email yet); one AI provider; Copilot answers only from reviewed workspace data and may abstain; unreviewed conflicting terms are shown but not flagged as conflicts.
- **Data:** where it is stored (region), who can access it (named operators), how it is deleted at the end.
