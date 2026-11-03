# Supplier and document workspaces — quality review

Scope: `/suppliers`, `/suppliers/[id]`, `/documents`, `/documents/[id]`, supplier forms, document metadata uploads, command search, and links from project documents and evidence. Existing design-system and dialog conventions were retained. Concurrent sidebar work is outside this review.

## Interface review

| Domain | Evidence and outcome |
| --- | --- |
| Accessibility | Semantic tables with native links and buttons; named filters and row menus; associated inline errors; first-invalid-field focus; Radix dialog and menu keyboard behavior. Browser journeys include keyboard activation and destructive confirmation. |
| Layout | No page overflow at 320, 390, 768, 1024 and 1440px across both directories and details. Secondary columns collapse while names, status and actions remain. Desktop directory, mobile library and document-detail screenshots inspected. |
| Writing | Czech operational copy; no fabricated extraction, file preview or metrics. Browser-local metadata and supplier persistence are explicitly identified. Missing contact information and original files are stated directly. |
| Typography | Existing type scale, wrapping detail names, truncated directory names with full details reachable, and tabular numeric columns. |
| Color | Existing semantic tokens only. Rendered document text/status samples measured in light and dark themes: minimum 6.58:1 and 6.92:1 respectively. This is a sample check, not a claim of a whole-app contrast audit. |
| UI polish | Shared buttons, selects, floating surfaces, FormDialog and ConfirmDialog; consistent row spacing and always-available actions. Filter labels explicitly render before hydration. |

Findings fixed during implementation:

| Finding | Correction |
| --- | --- |
| Recreated supplier arrays remounted comparison controls and broke evidence focus restoration. | Memoize the shared catalog by demo state. Existing focus-restoration browser test passes. |
| Conditional unmounting bypassed dialog exit motion. | Keep closed form, upload and confirmation components mounted through the shared dialog exit. |
| Demo empty-state visibility could hide relations from deletion checks. | Deletion guards inspect fixture history even when that history is hidden. Covered by a selector test. |
| Local storage failure could be mistaken for a persistent supplier save. | Supplier mutations fail visibly; document metadata saves distinguish session-only fallback. |

## Motion review

| Before | After | Why |
| --- | --- | --- |
| Closing a workspace dialog unmounted its component immediately. | Controlled `open` state retains the dialog for its existing exit transition. | Preserves the documented 200ms entrance / 130ms exit and reduced-motion fade. |

No new motion engine or custom animations. Shared dialog and floating-surface CSS supplies transform/opacity motion, trigger origins and reduced-motion handling. Rows, searches, sorting and filter results update without movement. Rejected table staggering (frequent reading task), animated counts (no added meaning), and custom hover transforms (density and pointer precision). No remaining actionable motion findings in the workspace implementation from source review.

## Verification and limits

- `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` (23 tests).
- Existing production smoke suite: 34 checks.
- `e2e/records.mjs`: connected navigation, source disclosure, supplier create/edit and persistence, metadata upload, deletion cancellation/protection/removal, command search, keyboard opening, empty/loading/error recovery, and responsive geometry. Included in `npm run test:e2e`.
- Physical mobile hardware, screen-reader output, CPU/GPU profiling and 10% speed animation playback were not verified.
- Shared agent-memory preflight and verify were attempted; both refused the repository's changed/removed origin identity. No registry identity was changed.

Backend boundary: no authentication, server supplier database, original-file storage or ingestion pipeline exists. New records use the existing browser demo store; no extraction jobs or previews are simulated. Fixture offers and source references retain their original IDs and values.

Verdict: approve the exercised demo workflows. No unresolved high-impact findings in the reviewed workspace scope. The unverified hardware, assistive-technology and performance checks above remain outside this approval.
