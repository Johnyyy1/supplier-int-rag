# Dialogs

`src/components/ui/app-dialog.tsx` composes the existing Radix/shadcn primitive.

- `AppDialog`: controlled `open` / `onOpenChange`, `title`, optional `description`, `trigger`, `loading`, `dismissible`, and `size` (`compact`: 460px, `standard`: 520px, `large`: 640px).
- `AppDialogHeader`, `AppDialogBody`, `AppDialogFooter`: common spacing, scrollable content, and pinned actions. AppDialog renders its header; compose body and footer inside it.
- `FormDialog`: wraps the body and `actions` in a semantic form with `onSubmit`. Validate in the handler, label errors, focus the invalid input, and disable actions while submitting. Backdrop dismissal is disabled to protect edits; Escape cancels when idle.
- `ConfirmDialog`: takes `onConfirm` (sync or async), `confirmLabel`, and `destructive` (default true). Focus starts on Cancel, there is no implicit Enter submission, and a destructive confirmation ignores backdrop clicks. Async actions lock dismissal and duplicate submission; failure leaves the dialog open with an inline error.

Use `trigger` when possible; otherwise the dialog remembers the focused opener and restores it when still connected. Do not conditionally unmount the dialog when `open` becomes false: Radix needs the closed state to finish its exit.

Project creation retains field values on cancel and uses the same `demoActions.addDraft` as the full-page fallback at `/projects/new`. Optional descriptions are stored separately from requested product lists. Existing local drafts remain compatible.

## Appearance

The foundation uses existing popover, muted, border, and focus tokens. Dialog-specific dark token overrides follow the existing `.dark` convention without recoloring unrelated pages. The portaled currency menu receives the same dark surface tokens.

The panel enters with opacity, 0.97 scale, and 8px translation over 200ms, with a 130ms exit. Radix Presence retains the panel for CSS exit keyframes. Reduced motion uses a short fade only. No child stagger, bounce, animated blur, or new animation dependency.

## Development and verification

Visit `/dev/dialogs` on the development server. It demonstrates information, destructive confirmation, project creation, submission, validation, scrolling, and narrow width. Production returns 404; no navigation item is added.

- `node e2e/dialogs.mjs` (development server on port 3000; override `E2E_BASE`) checks focus, dismissal, submission, local persistence, scrolling, 320px geometry, reduced motion, and the fallback route; writes screenshots to `/tmp/dialog-*.png`.
- `npm run test:e2e` exercises the existing app against a production server on port 3123.
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

Visual review covered light/dark confirmation and mobile creation. Surface, typography, focus states, icon usage, and motion properties were inspected. Extra icon decoration and staggered field animation were rejected because they add noise to a frequent procurement task. Physical iOS/Android, screen-reader output, and slowed animation playback were not verified.
