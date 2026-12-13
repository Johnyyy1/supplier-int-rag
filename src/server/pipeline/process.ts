import { summarizeCalls, type AiCallRecord, type ModelClient } from "../ai/client.ts";
import { itemChunks, ITEMS_SYSTEM, OFFER_SYSTEM, offerPrompt, PROMPT_VERSION } from "./extract/prompt.ts";
import { ItemsProposal, OfferProposal, SCHEMA_VERSION, type ItemProposal } from "./extract/schema.ts";
import { TABLE_MAPPER_VERSION, tableItems, type TableMapping } from "./extract/table.ts";
import { parseDocument } from "./parse/index.ts";
import type { DocumentFormat, ParsedDocument } from "./types.ts";
import { normalizeItems, normalizeOffer, type NormalizedItem, type NormalizedOffer } from "./validate.ts";

export interface ProcessResult {
  parsed: ParsedDocument;
  offer: NormalizedOffer;
  items: NormalizedItem[];
  status: "completed" | "needs_review";
  versions: { parser: string; parserVersion: string; provider: string; model: string; promptVersion: string; schemaVersion: string };
  diagnostics: {
    rows: number;
    chunks: number;
    proposedItems: number;
    acceptedItems: number;
    /** How line items were found: a recognized table header (no model) or model citations. */
    itemsMethod: "table" | "model";
    tableMapper: string | null;
    tableMappings: TableMapping[] | null;
    parseMs: number;
    /** Wall time of all model calls (offer header + item chunks). Local-hardware numbers are not production estimates. */
    llmMs: number;
    offerMs: number;
    itemsMs: number;
    validationMs: number;
    ai: ReturnType<typeof summarizeCalls>;
    aiCalls: AiCallRecord[];
  };
}

/**
 * parse → extract → validate for one file, with no database or storage.
 * The worker persists the result; the evaluation harness scores it.
 *
 * Line items come from the deterministic table mapper whenever it can
 * explain every column and row; otherwise from the model. Both paths
 * produce cell citations and go through the same validation, so provenance
 * and review rules do not depend on the method. The offer header (supplier,
 * dates, terms) is free text and always uses the model.
 */
export async function processDocument(input: {
  bytes: Uint8Array;
  format: DocumentFormat;
  provider: ModelClient;
  signal?: AbortSignal;
  /** false forces model extraction for items, to measure the deterministic path against it. */
  tableMapping?: boolean;
  traceId?: string;
  onStage?: (stage: "parsing" | "extracting") => Promise<void> | void;
}): Promise<ProcessResult> {
  const { provider, signal, traceId } = input;
  const calls: AiCallRecord[] = [];
  await input.onStage?.("parsing");
  const parseStart = performance.now();
  const parsed = await parseDocument(input.bytes, input.format);
  const parseMs = Math.round(performance.now() - parseStart);

  await input.onStage?.("extracting");
  const offerStart = performance.now();
  const ai = { signal, traceId, promptVersion: PROMPT_VERSION, calls };
  const offerProposal = await provider.generate({ ...ai, system: OFFER_SYSTEM, prompt: offerPrompt(parsed), schema: OfferProposal });
  const offerMs = Math.round(performance.now() - offerStart);

  const itemsStart = performance.now();
  const table = input.tableMapping === false ? null : tableItems(parsed);
  const chunks = table ? [] : itemChunks(parsed);
  const proposals: ItemProposal[] = table?.proposals ?? [];
  for (const chunk of chunks) {
    const allowed = new Set(chunk.rows.map((row) => row.id));
    const { items } = await provider.generate({ ...ai, system: ITEMS_SYSTEM, prompt: chunk.prompt, schema: ItemsProposal });
    // Items attributed to context rows belong to another chunk (or are headers): drop them.
    proposals.push(...items.filter((item) => allowed.has(item.row.trim())));
  }
  const itemsMs = Math.round(performance.now() - itemsStart);

  const validationStart = performance.now();
  const items = normalizeItems(proposals, parsed, normalizeOffer(offerProposal, parsed));
  const offer = normalizeOffer(offerProposal, parsed, items);
  const status = offer.reviewStatus === "ok" && items.every((item) => item.reviewStatus === "ok") ? "completed" : "needs_review";
  const validationMs = Math.round(performance.now() - validationStart);
  return {
    parsed,
    offer,
    items,
    status,
    versions: {
      parser: parsed.parser,
      parserVersion: parsed.parserVersion,
      provider: provider.name,
      model: provider.model,
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    },
    diagnostics: {
      rows: parsed.rows.length,
      chunks: chunks.length,
      proposedItems: proposals.length,
      acceptedItems: items.length,
      itemsMethod: table ? "table" : "model",
      tableMapper: table ? TABLE_MAPPER_VERSION : null,
      tableMappings: table?.mappings ?? null,
      parseMs,
      llmMs: calls.reduce((total, call) => total + call.latencyMs, 0),
      offerMs,
      itemsMs,
      validationMs,
      ai: summarizeCalls(calls),
      aiCalls: calls,
    },
  };
}
