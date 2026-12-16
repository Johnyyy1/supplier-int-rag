# Dependency audit

**Update 2026-12-16 (M5.1):** 11 moderate, 0 high, 0 critical. New since the table below: [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), `semver` ReDoS in range parsing. It comes in through `next` → `sharp` (runtime) and the dev tools `eslint-config-next`, `typescript-eslint` and `shadcn` → `@babel/core`. **Not reachable with untrusted input:** `sharp` passes only its own package metadata and the Node and libvips versions to `semver` (`sharp/dist/libvips.*`, `utility.*`); the app never calls `semver`, and the dev tools do not run in production. Fixed in `semver` 7.8.6 / 6.3.2; `npm audit fix` could not be tried offline (remote fetch disabled). Re-check when `next` or `sharp` updates. `better-auth` 1.7.29 (added in M5.1, pinned exactly) has no advisory.

Status as of 2026-12-13 (`npm audit`, branch `feat/m2.1-procurement-engine`): **10 moderate, 0 high, 0 critical** (production dependencies alone: 6 moderate). None of the vulnerable code paths is reachable from the application. Re-check when any of these packages changes.

M2.1 adds an XLSX **export** written with exceljs, which changes the earlier "read-only" assumption. The actual write path was traced in `node_modules/exceljs` 4.4.0: `Workbook.xlsx.writeBuffer()` → `lib/xlsx/xlsx.js` `write()` → `lib/utils/zip-stream.js` `ZipWriter`, which uses **JSZip 3.10.2**. `archiver` is required only by `lib/stream/xlsx/workbook-writer.js` (the streaming `WorkbookWriter`), which the app never imports. The export writes no conditional formatting, so exceljs' only `uuid` call (`cf-rule-ext-xform.js`, `v4()` without a buffer) is not reached either.

| Advisory | Comes in through | Vulnerable path | Do we reach it? |
| --- | --- | --- | --- |
| [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g): `glob` ignore pattern bypass when `root`/`cwd` contains braces | `exceljs` → `archiver` → `archiver-utils`, `zip-stream` | `archiver.glob()` / `directory()` | **No.** Reading uses `workbook.xlsx.load`; writing (`src/server/procurement/export.ts`) uses `workbook.xlsx.writeBuffer`, i.e. JSZip. `archiver` is never loaded, and nothing calls `glob`. |
| [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq): `uuid` missing bounds check in v3/v5/v6 when `buf` is passed | `exceljs` → `uuid` | `v3`/`v5`/`v6` with a `buf` argument | **No.** exceljs calls only `uuidv4()` without a buffer, and only when writing conditional formatting, which the export does not use. |
| [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99): `esbuild` dev server answers cross-origin requests | `drizzle-kit` (dev dependency) → `@esbuild-kit/*` → `esbuild` 0.18 | `esbuild serve` | **No.** drizzle-kit uses esbuild to load `drizzle.config.ts` for `npm run db:generate`; it never starts esbuild's dev server. Absent from the production build. |

## Export hardening

- No formulas are written; the test asserts that no cell of any sheet is a formula.
- Text starting with `=`, `+`, `-`, `@`, tab or CR is prefixed with `'` (OWASP formula-injection guidance), because supplier text and request names are untrusted and users re-save XLSX as CSV.
- Amounts are written as numbers only when the double reads back to the identical decimal; otherwise as text. `export.test.ts` reads every amount of every dataset case back.
- The download is `attachment`, `nosniff`, `private, no-store`, behind the same auth and workspace check as the API.

## Why not `npm audit fix --force`

npm's proposed fixes are downgrades across a major version: `exceljs` 4.4.0 → 3.4.0 and `drizzle-kit` 0.31 → 0.18.1. Both would lose features we use and bring older code, so the fix is worse than the finding.

## What would change this assessment

- Switching the export to exceljs' streaming `WorkbookWriter` (that loads `archiver`). Then pin patched `archiver`/`glob` through `overrides` and test the output, or keep the buffered writer.
- Writing conditional formatting with exceljs (reaches `uuid`, still only `v4()` without a buffer).
- Running `drizzle-kit studio` or any esbuild server on a shared network.
- A new exceljs or drizzle-kit release that drops these transitive versions: upgrade then.

CI runs `npm audit --audit-level=high`, so a high or critical finding fails the build; moderate findings are reported and tracked here.
