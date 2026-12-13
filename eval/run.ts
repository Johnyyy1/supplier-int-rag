// Runs the real pipeline (parse → table mapping or model → validate) on the
// fixture corpus and scores it against hand-written ground truth. No mocks: it
// needs a configured extraction provider (AI_EXTRACTION_*), which always reads
// the offer header. Usage:
//   npm run eval [-- --out eval/results/name.json] [--no-table-mapping]
// --no-table-mapping forces model extraction of items, for comparison.
// Timings on local hardware are development measurements, not production estimates.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, totalmem } from "node:os";
import { PROMPT_VERSION } from "../src/server/pipeline/extract/prompt.ts";
import { ProviderError } from "../src/server/ai/core.ts";
import { describeWorkload, extractionClientFromEnv, workloadFromEnv } from "../src/server/ai/config.ts";
import { TABLE_MAPPER_VERSION } from "../src/server/pipeline/extract/table.ts";
import { SCHEMA_VERSION } from "../src/server/pipeline/extract/schema.ts";
import { compare, trim } from "../src/server/pipeline/numbers.ts";
import { processDocument, type ProcessResult } from "../src/server/pipeline/process.ts";
import { PermanentError, type DocumentFormat, type SourceLocator } from "../src/server/pipeline/types.ts";
import type { NormalizedItem } from "../src/server/pipeline/validate.ts";

interface ExpectedItem {
  key: string;
  unitPrice: string | null;
  basis: string | null;
  quantity: string | null;
  totalPrice: string | null;
  packageSize?: string;
  ean?: string;
  flags?: string[];
  source: { page?: number; sheet?: string; row?: number };
}
interface ExpectedFixture {
  file: string;
  format: DocumentFormat;
  outcome: "parsed" | "failed";
  failureCode?: string;
  offer?: Record<string, string | null>;
  items?: ExpectedItem[];
}

const dir = new URL(".", import.meta.url).pathname;
const expected: { fixtures: ExpectedFixture[] } = JSON.parse(readFileSync(`${dir}expected.json`, "utf8"));
const provider = extractionClientFromEnv();
const workload = workloadFromEnv("extraction");
if (!provider || !workload) throw new Error("Set AI_EXTRACTION_PROVIDER (and its model settings) to run the evaluation.");
const tableMapping = !process.argv.includes("--no-table-mapping");
// Dataset version: hash of the ground truth and every fixture, so results are tied to exact inputs.
const datasetHash = createHash("sha256").update(readFileSync(`${dir}expected.json`));
for (const fixture of expected.fixtures) datasetHash.update(readFileSync(`${dir}fixtures/${fixture.file}`));

const sameDecimal = (a: string | null, b: string | null) => (a === null || b === null ? a === b : compare(a, b) === 0);
const basisOf = (item: NormalizedItem) =>
  item.priceBasisUnit && item.priceBasisQuantity ? `${trim(item.priceBasisQuantity)} ${item.priceBasisUnit}` : null;
function sourceMatches(locator: SourceLocator | null | undefined, source: ExpectedItem["source"]) {
  if (!locator) return false;
  if (locator.kind === "pdf") return locator.page === source.page;
  if (locator.kind === "xlsx") return locator.sheet === source.sheet && Number(locator.cell.replace(/^[A-Z]+/, "")) === source.row;
  return locator.row === source.row;
}

// "…Contains" expectations match a substring of free-text offer fields.
const CONTAINS: Record<string, string> = {
  supplierNameContains: "supplierNameText",
  paymentTermsContains: "paymentTerms",
  deliveryTermsContains: "deliveryTerms",
};

const tally = () => ({ ok: 0, total: 0 });
const metrics = {
  parsing: tally(),
  recall: tally(),
  precision: tally(),
  price: tally(),
  unit: tally(),
  source: tally(),
  otherFields: tally(),
  unknownHandling: tally(),
  offerFields: tally(),
};
const count = (metric: keyof typeof metrics, ok: boolean) => {
  metrics[metric].total++;
  if (ok) metrics[metric].ok++;
};
const report: Record<string, unknown>[] = [];

for (const fixture of expected.fixtures) {
  const bytes = readFileSync(`${dir}fixtures/${fixture.file}`);
  console.log(`Processing ${fixture.file}…`);
  const started = Date.now();
  let parsedSuccessfully = false;
  let result: ProcessResult | null = null;
  let failure: string | null = null;
  try {
    result = await processDocument({ bytes, format: fixture.format, provider, tableMapping, onStage: (stage) => { if (stage === "extracting") parsedSuccessfully = true; } });
  } catch (error) {
    if (error instanceof PermanentError) failure = error.code;
    else if (error instanceof ProviderError) failure = "extraction_failed";
    else throw error;
  }
  const mismatches: string[] = [];
  count("parsing", fixture.outcome === "failed" ? failure === fixture.failureCode : parsedSuccessfully);
  if (fixture.outcome === "failed" || !result) {
    if (fixture.outcome === "failed" && failure !== fixture.failureCode) mismatches.push(`expected failure ${fixture.failureCode}, got ${failure ?? "success"}`);
    if (!result && fixture.outcome !== "failed") {
      mismatches.push(`Extraction failed: ${failure}`);
      for (const item of fixture.items ?? []) {
        count("recall", false);
        count("price", false);
        count("unit", false);
        count("source", false);
        mismatches.push(`${item.key}: missed`);
      }
    }
    report.push({ file: fixture.file, outcome: failure ?? "parsed", mismatches, ms: Date.now() - started });
    continue;
  }

  const rowText = new Map(result.parsed.rows.map((row) => [row.id, row.cells.map((cell) => cell.text).join(" ")]));
  const keyOf = (item: NormalizedItem) => fixture.items!.find((e) => rowText.get(item.sourceRowId)?.includes(e.key))?.key ?? null;
  for (const item of result.items) {
    const ok = keyOf(item) !== null;
    count("precision", ok);
    if (!ok) mismatches.push(`unexpected item from ${item.sourceRowId}: ${item.description}`);
  }

  for (const want of fixture.items ?? []) {
    const item = result.items.find((candidate) => keyOf(candidate) === want.key);
    count("recall", !!item);
    if (!item) {
      mismatches.push(`${want.key}: missed`);
      continue;
    }
    const check = (metric: keyof typeof metrics, ok: boolean, label: string, got: unknown, wanted: unknown) => {
      count(metric, ok);
      if (!ok) mismatches.push(`${want.key} ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(wanted)}`);
    };
    check("price", sameDecimal(item.unitPrice, want.unitPrice), "unitPrice", item.unitPrice, want.unitPrice);
    check("unit", basisOf(item) === want.basis, "basis", basisOf(item), want.basis);
    const locator = (item.evidence.unit_price ?? item.evidence.description)?.locator;
    check("source", sourceMatches(locator, want.source), "source", locator, want.source);
    for (const field of ["quantity", "totalPrice"] as const)
      check(want[field] === null ? "unknownHandling" : "otherFields", sameDecimal(item[field], want[field]), field, item[field], want[field]);
    if (want.unitPrice === null) count("unknownHandling", item.unitPrice === null);
    if (want.basis === null) count("unknownHandling", basisOf(item) === null);
    if (want.packageSize) check("otherFields", sameDecimal(item.packageSize, want.packageSize), "packageSize", item.packageSize, want.packageSize);
    if (want.ean) check("otherFields", item.ean === want.ean, "ean", item.ean, want.ean);
    if (want.flags)
      check("unknownHandling", item.issues.some((issue) => want.flags!.includes(issue.code)) && item.reviewStatus === "needs_review", "flag", item.issues.map((i) => i.code), want.flags);
  }

  for (const [field, want] of Object.entries(fixture.offer ?? {})) {
    const offer = result.offer as unknown as Record<string, string | null>;
    const contains = field in CONTAINS;
    const got = offer[CONTAINS[field] ?? field];
    const ok = want === null ? got === null : contains ? !!got?.includes(want) : got === want;
    count(want === null ? "unknownHandling" : "offerFields", ok);
    if (!ok) mismatches.push(`offer ${field}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
  report.push({ file: fixture.file, outcome: result.status, items: result.items.length, mismatches, ms: Date.now() - started, ...result.diagnostics });
}

const summary = Object.fromEntries(
  Object.entries(metrics).map(([name, { ok, total }]) => [name, { ok, total, rate: total ? Math.round((ok / total) * 1000) / 10 : null }]),
);
const output = {
  date: new Date().toISOString(),
  provider: provider.name,
  model: provider.model,
  config: describeWorkload(workload),
  itemExtraction: tableMapping ? `table mapping when recognized (${TABLE_MAPPER_VERSION}), model otherwise` : "model only (--no-table-mapping)",
  datasetVersion: `sha256:${datasetHash.digest("hex").slice(0, 16)}`,
  environment: { node: process.version, platform: `${platform()}-${arch()}`, cpu: cpus()[0]?.model, memoryGb: Math.round(totalmem() / 2 ** 30), note: "local development hardware; not a production latency estimate" },
  promptVersion: PROMPT_VERSION,
  schemaVersion: SCHEMA_VERSION,
  summary,
  fixtures: report,
};
for (const entry of report) {
  console.log(`\n${entry.file}: ${entry.outcome} (${Math.round(Number(entry.ms) / 1000)} s${entry.itemsMethod ? `, items via ${entry.itemsMethod}, parse ${entry.parseMs} ms, model ${entry.llmMs} ms, validation ${entry.validationMs} ms` : ""})`);
  for (const mismatch of entry.mismatches as string[]) console.log(`  ✗ ${mismatch}`);
}
console.log("\nmetric            ok/total   rate");
for (const [name, value] of Object.entries(summary)) console.log(`${name.padEnd(18)}${`${value.ok}/${value.total}`.padEnd(11)}${value.rate ?? "—"} %`);
const outArg = process.argv.indexOf("--out");
if (outArg > 0) {
  mkdirSync(`${dir}results`, { recursive: true });
  writeFileSync(process.argv[outArg + 1], `${JSON.stringify(output, null, 2)}\n`);
}
