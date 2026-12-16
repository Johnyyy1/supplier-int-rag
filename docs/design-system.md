# Glass Workspace design system

One system for the whole app: the Glass Workspace concept (dashboards, hierarchy, readiness, recommended purchase) with the focused comparison workspace and contextual Copilot of Concept 1 and the evidence inspector, numerals and keyboard-first tables of Concept 2. The approved concepts live in `docs/glass-redesign/` and are the visual benchmark.

Tokens live in `src/app/tokens.css` (light and dark), materials, motion and utilities in `src/app/globals.css`, spring presets in `src/lib/motion.ts`. Light is the default; `next-themes` stores the choice under `si.theme` and puts `.dark` on `<html>`. Type is Geist Sans and Geist Mono from the `geist` package.

## Materials

| Layer | Material | Used for |
| --- | --- | --- |
| Canvas | `mesh-app` | Cool frosted background behind the shell and auth pages |
| Controls in chrome | `glass-thin` | Buttons and pills that sit on glass |
| Navigation and toolbars | `glass` | Floating top bar, mobile tab bar |
| Sidebar, drawers, search | `glass-thick` | Sidebar, Copilot dock, command palette, bottom sheets, side panels |
| Content | `card` / `bg-panel` | Tables, financial figures, documents, forms, evidence |
| Menus, popovers | `popover floating-surface` | Selects, menus, autocomplete |

Rules: financial data, tables and documents always sit on solid `card` surfaces. Never put glass on glass: a control inside a glass panel uses `glass-thin` or a solid fill, never another `glass`. Separate a surface by one means (fill, hairline or elevation), not all three.

## Money and certainty

Every decision amount carries its basis through `MoneyFigure` / `BasisTag` (`src/components/ui/money.tsx`): `verified` (Ověřeno), `conditional` (Podmíněně), `lower_bound` (Dolní mez), `estimated` (Odhad) and `missing` (Chybí údaje). Icon and label carry the meaning, never colour alone.

- Values are only displayed. Components format strings the engine produced; they never add, round or convert money. The allocation bar on the recommended purchase is proportioned by line count for that reason.
- A conditional saving is labelled "Podmíněně, není zaručeno"; a lower bound is never shown as a price.
- With no recommended scenario the summary shows the headline and status only, never a total.
- Large figures use Geist Sans with tabular numerals (`tabular`); dense table numbers use Geist Mono (`num`).

## Layout

- Shell: floating sidebar (236 px, collapses to 64 px with ⌘B), floating glass top bar with breadcrumbs, ⌘K palette and the Copilot toggle, scrolling `main#main`. Pages use `mx-auto max-w-[1600px] px-4 pt-3 pb-6 md:px-6`; reading pages (settings) use `max-w-3xl`.
- Fragment targets in the scroller get `scroll-margin-top` so anchors and `SectionNav` clear the floating bar.
- Card headers: `text-[15px] font-semibold`, `px-5 py-3.5`, hairline below. Table headers: `text-xs` muted on `bg-hover/60`.
- Copilot is a contextual workspace opened with ⌘J or the top-bar toggle. On desktop it is a dock that takes width from the page, so it never covers evidence; below 1024 px it is a bottom sheet. Pages register their scope with `useCopilotScope` (project, request, comparison, document).
- The comparison matrix is full width. `J`/`K` or arrows move the active row, `Enter` opens the evidence inspector, `Esc` closes it. From 1280 px the inspector is a sticky column beside the table; below that it is a bottom sheet.
- Mobile: floating glass tab bar (Přehled, Projekty, Nákup, Dokumenty, Více), bottom sheets instead of side panels, request lines become two-column cards with labels.

## Controls and motion

Components wrap Base UI (`@base-ui/react`) with the previous Radix-style APIs, so call sites keep `asChild`, `onValueChange` and `onSelect`. Standard controls are 36 px, large 40 px, coarse pointers at least 44 px; fields use 16 px text below the desktop breakpoint.

Motion is spring based through `MotionConfig reducedMotion="user"`: shared-layout pills for navigation and `Segmented`, sidebar collapse, panels entering from the right, sheets from the bottom, `materialize` for inspectors and empty states, `answer-reveal` for streamed Copilot answers. `PillBeam` (`border-beam`) runs at constant speed with 7 segments while the Copilot works; `ToolGlow` (`voice-glow`) shows tool progress from a synthetic level and never uses the microphone. Reduced motion replaces movement with fades and stops the beam, avatar and glow.

## Checks

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`. Browser suites run against disposable databases only (`si_e2e`, see `docs/database.md`): `e2e/procurement.mjs`, `e2e/copilot.mjs`, `e2e/buyer-workspace.mjs`, `e2e/smoke.mjs`, `e2e/sidebar.mjs`, `e2e/dialogs.mjs`, `e2e/components.mjs`. `/dev/components` shows every control in both themes.
