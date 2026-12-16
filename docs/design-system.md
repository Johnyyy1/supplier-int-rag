# Shared interface foundation

Tokens live in `src/app/globals.css`. Apply `.dark` at the document root so Radix portals and native controls share the theme. The production theme defaults to light; the development playground provides a reversible theme switch.

| Role | Surface | Elevation |
| --- | --- | --- |
| Application canvas | `background` | None |
| Sidebar | `sidebar` | Structural border |
| Cards and panels | `card` | `shadow-raised` when raised |
| Form controls | `control` | `shadow-control` |
| Menus and selects | `popover` | `floating-surface` / `shadow-floating` |
| Dialogs | `popover` | `elevation-dialog` |

Borders communicate structure. Light and dark themes have independently tuned multi-layer shadows. Preserve existing screen layout and density overrides when consuming these components.

Standard controls are 36px high, large buttons 40px, and coarse-pointer controls at least 44px. Small toolbar variants remain available. Fields use 16px text below the desktop breakpoint to prevent iOS input zoom. Prices, quantities, and form values use tabular numerals. Labels use 20px line height to accommodate Czech diacritics.

Buttons accept `loading` for native button actions: the original label remains accessible and reserves width while a centered Lucide spinner is shown. Loading disables submission. Keep `asChild` for links and Radix triggers; use native buttons for async actions.

Motion uses CSS: 120ms pointer press, 150ms state feedback, 200ms dialog entrance, 100ms exit, and the existing strong ease-out. Keyboard presses do not scale. Keyboard-focused floating content skips entrance movement; reduced motion uses fades and a static loading indicator. Menus retain Radix keyboard navigation and trigger-based transform origins. No table or navigation animation was introduced.

`/dev/components` demonstrates both themes, variants, interactive and reference states, loading, errors, uploads, native dates, menus and dialogs. It returns 404 outside development. `/dev/dialogs` retains the complete dialog examples.

Checks: `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`; `npm run test:e2e` targets a production server on port 3123. With a development server on port 3000, `node e2e/components.mjs` checks loading stability, accessible names, keyboard activation, menus, dialogs, themes, reduced motion and 1280/375/320px widths. Screenshots are written to `/tmp/components-*.png`.

## Procurement workspace

The shell uses a cool grey canvas, white work surfaces and a single teal action color. Dark mode replaces the same semantic variables at the document root. The account menu persists the preference in browser storage when available. Reserve green for verified outcomes, amber for qualifications and red for blocking issues. Always pair status color with text.

Use the existing Radix controls, application dialogs, tooltip provider, skeletons and state messages. Use SectionNav for in-page links to mounted headings. Keep large tables in local scroll areas with sticky headings, a keyboard focus target where the contents have no controls, and tabular figures. On phones, editable request lines stack their named fields. Read-only comparisons keep the columns aligned.

Use the engine's returned labels and amounts. Never total an incomplete set in a view or use zero as a missing price. Coverage bars count covered lines. Allocation bars count assigned lines, not expenditure. A change to a filter or the visibility of the editor must never change the exported snapshot.

See the [buyer workspace audit](buyer-workspace/report.md) and [local screenshot gallery](buyer-workspace/index.html).
