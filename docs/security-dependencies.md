# Dependency audit

Status as of 2026-12-13 (`npm audit`, branch `feat/m2-product-intelligence`): **10 moderate, 0 high, 0 critical.** None of the vulnerable code paths is reachable from the application. Re-check when any of these packages changes.

| Advisory | Comes in through | Vulnerable path | Do we reach it? |
| --- | --- | --- | --- |
| [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g): `glob` ignore pattern bypass when `root`/`cwd` contains braces | `exceljs` → `archiver` → `archiver-utils`, `zip-stream` | `archiver.glob()` / `directory()` while *writing* zip files | **No.** `archiver` is required only by exceljs' streaming `WorkbookWriter`. The app only *reads* XLSX (`src/server/pipeline/parse/xlsx.ts`, `workbook.xlsx.load`). The comparison export is CSV built in the browser (`src/lib/domain/export.ts`). Nothing calls `glob` with a user-controlled root. |
| [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq): `uuid` missing bounds check in v3/v5/v6 when `buf` is passed | `exceljs` → `uuid` | `v3`/`v5`/`v6` with a `buf` argument | **No.** exceljs calls only `uuidv4()` without a buffer, in conditional-formatting writing. |
| [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99): `esbuild` dev server answers cross-origin requests | `drizzle-kit` (dev dependency) → `@esbuild-kit/*` → `esbuild` 0.18 | `esbuild serve` | **No.** drizzle-kit uses esbuild to load `drizzle.config.ts` for `npm run db:generate`; it never starts esbuild's dev server. It is a dev dependency, absent from the production build. |

## Why not `npm audit fix --force`

npm's proposed fixes are downgrades across a major version: `exceljs` 4.4.0 → 3.4.0 and `drizzle-kit` 0.31 → 0.18.1. Both would lose features we use and bring older code, so the fix is worse than the finding.

## What would change this assessment

- Any XLSX **export** written with exceljs (the M2.1 export plan). Then either generate XLSX without `WorkbookWriter`'s archiver path or pin a patched `archiver`/`glob` through `overrides` and test the output.
- Running `drizzle-kit studio` or any esbuild server on a shared network.
- A new exceljs or drizzle-kit release that drops these transitive versions: upgrade then.

CI runs `npm audit --audit-level=high`, so a high or critical finding fails the build; moderate findings are reported and tracked here.
