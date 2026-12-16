// Copies stored originals from one storage to another, typically local disk to a
// private S3 bucket before the first deployment (docs/operations.md, "Storage
// migration"). Dry run by default. Never modifies or deletes the source, and
// verifies every copy against the sha256 recorded at upload.
//
//   node src/server/storage-migrate.ts --from-dir .data/uploads            # dry run: what would be copied
//   STORAGE_DRIVER=s3 S3_BUCKET=… node src/server/storage-migrate.ts --from-dir .data/uploads --apply
//
// Reads document_versions across all workspaces, so it runs as the migration
// owner from an operator machine, not through the app role.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { closeDb, controlPlaneDb, schema } from "./db/client.ts";
import { localStorage, storageFromEnv, type ObjectStorage } from "./storage.ts";

type Row = { storageKey: string; sha256: string };
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function migrateOriginals(rows: Row[], source: ObjectStorage, target: ObjectStorage, apply: boolean) {
  const report = { total: rows.length, wouldCopy: 0, copied: 0, alreadyPresent: 0, missing: [] as string[], checksumMismatch: [] as string[], conflict: [] as string[] };
  for (const row of rows) {
    const bytes = await source.get(row.storageKey).catch(() => null);
    if (!bytes) { report.missing.push(row.storageKey); continue; }
    if (sha(bytes) !== row.sha256) { report.checksumMismatch.push(row.storageKey); continue; }
    const existing = await target.get(row.storageKey).catch(() => null);
    if (existing) {
      if (sha(existing) === row.sha256) report.alreadyPresent++;
      else report.conflict.push(row.storageKey);
      continue;
    }
    if (!apply) { report.wouldCopy++; continue; }
    await target.put(row.storageKey, bytes);
    const copy = await target.get(row.storageKey);
    if (sha(copy) !== row.sha256) report.conflict.push(row.storageKey);
    else report.copied++;
  }
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { "from-dir": { type: "string" }, apply: { type: "boolean", default: false } } });
  if (!values["from-dir"]) throw new Error("--from-dir is required");
  const rows = await controlPlaneDb().select({ storageKey: schema.documentVersions.storageKey, sha256: schema.documentVersions.sha256 }).from(schema.documentVersions);
  const report = await migrateOriginals(rows, localStorage(values["from-dir"]), storageFromEnv(), values.apply);
  console.log(JSON.stringify({ mode: values.apply ? "apply" : "dry-run", ...report }, null, 2));
  await closeDb();
  if (report.missing.length || report.checksumMismatch.length || report.conflict.length) process.exitCode = 1;
}
