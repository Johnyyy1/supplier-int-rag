// Shared contract between the Copilot server and its UI. Values the user acts on
// (money, quantities) live in `facts`, copied by the server from validated tool
// results; model-written text refers to them by id and never carries them.

export type Language = "cs" | "en";

export type SourceRef =
  | { kind: "passage"; versionId: string; id: string; rowId?: string; cellId?: string }
  | { kind: "term"; versionId: string; id: string; revision: string }
  | { kind: "comparison"; id: string; requestLineId: string };

export type FactKind = "money" | "quantity" | "unit_price" | "count" | "source_value" | "percent";

/**
 * What a money value is. Set by the server from the tool result that produced
 * it, never by the model, and checked against the question before display.
 */
export type ValueKind =
  | "unit_price" // price per request unit of one offer line
  | "line_total" // product subtotal: one request line from one supplier (or the lowest for that line)
  | "partial_supplier_subtotal" // a supplier's sum over the lines it offers, when it does not offer them all
  | "supplier_total" // a supplier's complete total for every line, with known terms
  | "optimized_total" // the solver's best allocation under the stated constraints, verified
  | "conditional_total" // a solver result that unknown facts could change
  | "lower_bound" // unknown non-negative costs counted as 0: not an achievable price
  | "historical_total" // a total from an earlier stored comparison
  | "cost_component" // goods, delivery or fees of a total
  | "difference" // change between two stored comparisons
  | "absolute_savings"
  | "percentage_savings";

export interface FinancialSemantics {
  valueKind: ValueKind;
  requestId: string;
  requestVersion: number;
  comparisonId: string;
  comparisonAsOf: string;
  /** latest stored comparison of the request, an older one, or a transient recalculation of a stored input. */
  snapshot: "latest" | "historical" | "recalculated";
  /** Suppliers the value covers (all suppliers of an allocation); empty = not supplier-specific. */
  supplierIds: string[];
  requestLineId?: string;
  productId?: string;
  /** Purchase quantity and unit the value is for (line values). */
  quantity?: string;
  unit?: string;
  currency: string;
  vat: "net" | "gross";
  /** unit_price: per request unit; otherwise the purchase. */
  priceBasis: "per_unit" | "purchase";
  coverage: { lines: number; of: number };
  included: ("goods" | "delivery" | "fees")[];
  /** Cost parts that are unknown or not part of this value. */
  excluded: ("goods" | "delivery" | "fees")[];
  component?: "goods" | "delivery" | "fees";
  /** Unknown facts that could change the value. */
  missing: string[];
  calculation: "verified" | "conditional" | "lower_bound";
  optimality: "optimal" | "not_proven_optimal" | "not_optimized" | "not_applicable";
  /** Scenario constraints the value was calculated under (null = not a scenario value). */
  constraints: { maxSuppliers: number | null; excludeSupplierIds: string[]; onlySupplierIds: string[] | null; quantityOverrides: { requestLineId: string; quantity: string }[] } | null;
}

export interface Fact {
  id: string;
  kind: FactKind;
  label: string;
  /** Exact decimal string from the tool result. */
  value: string;
  /** Formatted from `value` by the server (never by the model). */
  display: string;
  currency?: string;
  unit?: string;
  basis?: "net" | "gross";
  /** authoritative = stored engine result or record; derived = transient deterministic calculation; document = original source value. */
  authority: "authoritative" | "derived" | "document";
  tool: string;
  operationId: string;
  scope: { comparisonId?: string; baseComparisonId?: string; scenarioId?: string; requestLineId?: string; supplierId?: string; offerLineId?: string };
  /** Money facts only (absent in answers stored before M5.1.1). */
  semantics?: FinancialSemantics;
}

export type Segment = { text: string } | { fact: string };

export type ClaimType = "calculation" | "numeric" | "document" | "interpretation" | "recommendation";
export type ClaimVerification =
  | "verified_calculation" // every value is a fact from a deterministic tool result
  | "quote_verified" // valid, authorized citation whose quote matches the source
  | "citation_resolved" // valid, authorized citation; support for the wording is not established
  | "interpretation" // model reasoning over verified material, labeled as such
  | "recommendation";
export interface AnswerCitation {
  source: SourceRef;
  /** Source status: approved / corrected terms vs proposed (unreviewed) terms vs original document text vs calculation snapshot. */
  status: string;
  label: string;
  quote?: string;
}
export interface AnswerClaim {
  type: ClaimType;
  segments: Segment[];
  verification: ClaimVerification;
  /** Deterministic support signal: every number in the claim occurs in the cited evidence. Not semantic entailment. */
  numbersInEvidence: boolean | null;
  citations: AnswerCitation[];
}

export type RejectReason =
  | "unknown_fact" | "unverified_amount" | "currency_mismatch" | "unit_mismatch" | "unsupported_number"
  | "no_tool_result" | "no_valid_citation" | "invalid_citation"
  // A grounded value that does not answer the question as asked (other scope, constraints, quantity, snapshot, VAT basis or kind).
  | "irrelevant_value";
export interface Rejected { field: string; text: string; reason: RejectReason }

export interface AnswerTable {
  kind: "supplier_comparison" | "allocation" | "line_offers" | "snapshot_delta";
  title: string;
  /** Where the numbers come from: a stored comparison snapshot or a transient recalculation of one. */
  provenance: { comparisonId: string; asOf: string; currency: string; basis: "net" | "gross"; transient: boolean };
  columns: string[];
  rows: { cells: string[]; tone?: "muted" | "warning" | "total" }[];
  notes: string[];
}

export type AnswerStatus = "answered" | "partial" | "needs_clarification" | "insufficient_evidence" | "out_of_scope" | "limit_reached" | "failed";

export interface VerifiedAnswer {
  status: AnswerStatus;
  language: Language;
  summary: Segment[];
  claims: AnswerClaim[];
  facts: Record<string, Fact>;
  tables: AnswerTable[];
  assumptions: string[];
  missingInformation: string[];
  conflicts: string[];
  nextSteps: string[];
  clarification: { question: string; options: string[] } | null;
  rejected: Rejected[];
  checks: { numbers: { checked: number; grounded: number; rejected: number }; citations: { checked: number; valid: number; invalid: number }; facts: { referenced: number; unknown: number } };
  /** True when no tool ran: nothing in the answer comes from workspace data. */
  ungrounded: boolean;
}

export interface CopilotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "complete" | "cancelled" | "failed";
  answer: VerifiedAnswer | null;
  createdAt: string;
}

export interface ConversationScope {
  project: { id: string; name: string } | null;
  request: { id: string; name: string } | null;
  comparison: { id: string; asOf: string; createdAt: string } | null;
  document: { id: string; filename: string; supplier: string | null } | null;
}

export interface ConversationSummary { id: string; title: string; projectId: string | null; updatedAt: string }

export type StreamEvent =
  | { type: "accepted"; messageId: string; traceId: string }
  | { type: "progress"; step: number; phase: "model" | "verifying" }
  | { type: "tool"; callId: string; tool: string; state: "running" | "done" | "error" | "blocked"; ms?: number }
  | { type: "answer"; message: CopilotMessage }
  | { type: "error"; code: string; message: string };

/** Exact decimal string → "114 800,00" (cs) or "114,800.00" (en), no float conversion. */
export function formatAmount(value: string, places: number | null, language: Language = "cs") {
  const negative = value.startsWith("-");
  const [integer, fraction = ""] = value.replace(/^-/, "").split(".");
  const digits = places === null ? fraction.replace(/0+$/, "") : fraction.padEnd(places, "0").slice(0, places);
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, language === "cs" ? " " : ",");
  return `${negative ? "−" : ""}${grouped}${digits ? (language === "cs" ? "," : ".") + digits : ""}`;
}

export const TOOL_LABEL: Record<string, { cs: string; en: string }> = {
  getProjectOverview: { cs: "Přehled projektu", en: "Project overview" },
  getProcurementRequest: { cs: "Nákupní požadavek", en: "Procurement request" },
  getComparisonSummary: { cs: "Uložené porovnání", en: "Stored comparison" },
  compareSuppliers: { cs: "Srovnání dodavatelů", en: "Supplier comparison" },
  getEligibleOffers: { cs: "Nabídky k položce", en: "Offers for a line" },
  calculateScenarios: { cs: "Výpočet scénáře", en: "Scenario calculation" },
  compareSnapshots: { cs: "Porovnání s historií", en: "Historical comparison" },
  getSourceEvidence: { cs: "Zdroje čísel", en: "Source evidence" },
  explainMissingInformation: { cs: "Chybějící údaje", en: "Missing information" },
  listComparisonHistory: { cs: "Historie porovnání", en: "Comparison history" },
  searchSupplierDocuments: { cs: "Hledání v dokumentech", en: "Document search" },
  retrieveCommercialEvidence: { cs: "Obchodní podmínky", en: "Commercial terms" },
  lookupSupplier: { cs: "Vyhledání dodavatele", en: "Supplier lookup" },
  lookupProduct: { cs: "Vyhledání produktu", en: "Product lookup" },
  submit_answer: { cs: "Sestavení odpovědi", en: "Composing answer" },
};
