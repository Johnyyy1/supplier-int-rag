import { CHUNKER_VERSION } from "../documents/representation.ts";
import type { QueryCategory } from "./query.ts";

export interface RetrievalEvent {
  operationId: string;
  correlationId?: string;
  tool: string;
  category?: QueryCategory;
  configuration?: "domain_lexical" | "domain_lexical_adjacent" | "structured" | "citation";
  indexVersion: typeof CHUNKER_VERSION;
  embeddingModel?: string | null;
  candidates?: Partial<Record<"identifier" | "lexical" | "semantic", number>>;
  retrievalMs?: number;
  contextMs?: number;
  fallback?: boolean;
  citation?: "valid" | "invalid";
  error?: "invalid_input" | "unavailable" | "execution_failed" | "response_limit";
  elapsedMs: number;
}

export type RetrievalTelemetry = (event: Readonly<RetrievalEvent>) => void;
export const retrievalIndexVersion = CHUNKER_VERSION;
