import { itemChunks, ITEMS_SYSTEM, OFFER_SYSTEM, offerPrompt, PROMPT_VERSION } from "./extract/prompt.ts";
import type { ExtractionProvider } from "./extract/providers.ts";
import { ItemsProposal, OfferProposal, SCHEMA_VERSION, type ItemProposal } from "./extract/schema.ts";
import { parseDocument } from "./parse/index.ts";
import type { DocumentFormat, ParsedDocument } from "./types.ts";
import { normalizeItems, normalizeOffer, type NormalizedItem, type NormalizedOffer } from "./validate.ts";

export interface ProcessResult {
  parsed: ParsedDocument;
  offer: NormalizedOffer;
  items: NormalizedItem[];
  status: "completed" | "needs_review";
  versions: { parser: string; parserVersion: string; provider: string; model: string; promptVersion: string; schemaVersion: string };
  diagnostics: { rows: number; chunks: number; proposedItems: number; acceptedItems: number; llmMs: number; parseMs: number };
}

/**
 * parse → extract → validate for one file, with no database or storage.
 * The worker persists the result; the evaluation harness scores it.
 */
export async function processDocument(input: {
  bytes: Uint8Array;
  format: DocumentFormat;
  provider: ExtractionProvider;
  signal?: AbortSignal;
  onStage?: (stage: "parsing" | "extracting") => Promise<void> | void;
}): Promise<ProcessResult> {
  const { provider, signal } = input;
  await input.onStage?.("parsing");
  const parseStart = Date.now();
  const parsed = await parseDocument(input.bytes, input.format);
  const parseMs = Date.now() - parseStart;

  await input.onStage?.("extracting");
  const llmStart = Date.now();
  const offerProposal = await provider.generate({ system: OFFER_SYSTEM, prompt: offerPrompt(parsed), schema: OfferProposal, signal });
  const chunks = itemChunks(parsed);
  const proposals: ItemProposal[] = [];
  for (const chunk of chunks) {
    const allowed = new Set(chunk.rows.map((row) => row.id));
    const { items } = await provider.generate({ system: ITEMS_SYSTEM, prompt: chunk.prompt, schema: ItemsProposal, signal });
    // Items attributed to context rows belong to another chunk (or are headers): drop them.
    proposals.push(...items.filter((item) => allowed.has(item.row.trim())));
  }
  const llmMs = Date.now() - llmStart;

  const items = normalizeItems(proposals, parsed, normalizeOffer(offerProposal, parsed));
  const offer = normalizeOffer(offerProposal, parsed, items);
  const status = offer.reviewStatus === "ok" && items.every((item) => item.reviewStatus === "ok") ? "completed" : "needs_review";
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
      llmMs,
      parseMs,
    },
  };
}
