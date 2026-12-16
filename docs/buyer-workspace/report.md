# Buyer workspace audit and implementation

Branch `feature/buyer-workspace` began at fetched `origin/main` revision `b6b042e`. [Screenshot gallery](index.html) · [Recorded walkthrough](demo.webm) · [Design system](../design-system.md)

## Scope and evidence

The audit followed sign-in, invitation, project creation, upload, document inspection, matching, purchasing, comparison, Excel download, Copilot and account revocation through Chrome. The baseline used the original production build, synthetic records and marked disposable PostgreSQL databases. The implementation retains Next.js App Router, React, TypeScript, Tailwind, Geist, Radix and Lucide. Project guidance came from AGENTS.md, the local Next guides, docs/design-system.md and the CI workflow.

The gallery includes 19 paired screens at each of 1440, 1024 and 390 CSS pixels, plus desktop dark views and workflow captures. Four additional views per width show the purchase index, editor, price matrix and field review in the new design. The recorded walkthrough uses a scripted planner. The comparisons are between independent fixture runs, so timestamps, project counts, conversations and identifiers can differ. The dashboard's example prices refer only to the labelled sample projects.

| Domain | Evidence | Findings |
| --- | --- | --- |
| Accessibility | Keyboard-only entry, mobile navigation, axe, dialog focus | Missing search target and keyboard access to wide tables |
| Layout | Chrome captures, overflow measurements, long request | Deep result placement, mobile line entry and filter compression |
| Writing | Shell identity, request, evidence and suggestions | Demo identity shown to members, unclear price and review scope |
| Typography | Project headings, dense tables and outcomes | Broken short labels and low prominence of totals |
| Color | Light and dark captures, automated contrast checks | Tab contrast regression during implementation |
| Interaction | Saved comparison, record review, matching and conversation history | Repeated navigation and no local search in long lists |

## Ranked findings

| Priority | Observed problem | Implementation and verification |
| --- | --- | --- |
| High | The account menu showed a fictional person and implied all changes stayed in the browser. | Render the active session name and membership choices from the existing identity API. Pass only display names and workspace IDs to the client. A successful workspace change reloads the document. Sign-in, invitation and revocation passed. |
| High | A populated request overflowed the viewport at 390 and 1024. Search referenced a missing results list. | Scope wide content locally, stack editable fields on phones, and associate search only while results exist. Checked keyboard entry and all three widths. |
| High | A buyer had to scroll through the editor to find a saved result. Old data could remain visible while a new snapshot loaded. | Saved requests open with the editor collapsed. Compare, history, assumptions and Excel stay accessible. Render results only for the selected ID. Unsaved changes retain their own warning. The workbook reconciliation test passed. |
| High | Dashboard counts covered a different population from the combined project list. | Removed the summary strip. Label uploaded projects separately and scope the queue and per-project price estimates to examples. Reuse the overview calculation with its coverage, shipping and VAT qualifications. |
| High | New neutral colors reduced inactive tab contrast. Some horizontally scrolling tables had no keyboard stop. | Use semantic muted text and focusable, named scroll groups. Rechecked axe and keyboard focus. |
| Medium | Procurement was reachable only through a project. | Added Nákup to navigation and search. The new page loads one selected project's authorized catalog at a time, remounting the panel when the selection changes. |
| Medium | Buyers repeatedly reopened the extraction dialog and scanned full matching lists. | Added previous and next record navigation, approval progress, clearer original quotes and search by description, code or supplier. Existing bulk eligibility, correction checks and audit events remain authoritative. |
| Medium | Dense comparisons hid supplier trade-offs. | Sticky headers, product filters, emphasized totals and labelled line-count bars clarify allocation and coverage. Conditional amounts and missing terms retain their engine labels. |
| Medium | History titles, generic chips and subdued evidence made conversations hard to revisit. | Added history search, wider titles, contextual Czech prompts, a grouped composer and clearer quotes and totals. Verified cancellation, progress, citation previews and persistence. Existing verification still gates answer display. |
| Medium | Auth, filters and settings used inconsistent spacing and mobile search could collapse. | Shared authentication surface, grouped member controls, one main landmark, responsive search and persisted theme choice. |

## Verification

- Production build, TypeScript, ESLint and whitespace checks passed. No runtime packages, backend code, migrations, tests or safety thresholds were replaced.
- The regression run passed 249 of 253 tests. Four opt-in live-provider tests were skipped. The sign-in limit test was rerun with the application's default after the browser-only environment had affected it.
- Synthetic matching precision gate, procurement (25 cases, 235 checks), commercial terms, lexical retrieval, M3 retrieval and all scripted Copilot splits passed. No paid models ran.
- Browser suites covered smoke, records, sidebar, identity, procurement, commercial review, Copilot, components, dialogs, landing, hero, hero optics, ingestion and demo recording. Development-only dialogs ran with local development auth. Session workflows ran against production builds. The local Ollama ingestion run resumed after the PDF review label was clarified, then passed authenticated download, XLSX, scan failure, document separation and restart checks.
- Added [a procurement regression test](../../e2e/buyer-workspace.mjs) using the existing disposable Copilot seed. It checks editor retention, the saved export target, filtering and overflow across all three widths.
- Automated axe checks used WCAG 2 A, AA and 2.1 AA tags on 18 populated desktop views. Additional checks covered the purchase comparison at all three widths in both themes. Final scans found no violations in those states. This is not a full accessibility certification.
- The gallery's 193 PNGs decoded in Chrome. The 1440 × 900 WebM played locally and runs about 21 seconds.

## Limits

Screen-reader testing, physical devices, a signed-in user belonging to multiple organizations, and production-scale supplier counts were outside the verified sample. The live provider tests stayed off. The review queue still uses the available demo comparisons. No new cross-project aggregation, inferred confidence scores or financial estimates were introduced. The local memory tool rejected the repository identity during preflight and verification, so no shared memory entry was written.
