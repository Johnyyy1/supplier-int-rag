"use client";

import { useCallback, useEffect, useState } from "react";
import type { SourceLocator } from "./domain/types";
import type { ReviewEvent, ReviewedRecord } from "./review";

/** Client access to real, persisted uploads (see src/server). Demo fixtures never come from here. */

export { isUuid } from "./ids";

export type VersionStatus = "uploaded" | "queued" | "parsing" | "extracting" | "completed" | "needs_review" | "failed";
export const ACTIVE_STATUSES: VersionStatus[] = ["uploaded", "queued", "parsing", "extracting"];

export interface RealDocument {
  id: string;
  filename: string;
  format: "pdf" | "xlsx" | "csv";
  projectId: string;
  projectName: string;
  supplierId: string;
  supplierName: string;
  createdAt: string;
  version: number;
  sizeBytes: number;
  status: VersionStatus;
  errorCode: string | null;
  errorMessage: string | null;
  currentRunId: string | null;
  itemCount: number;
  reviewCount: number;
}

export interface RealProject {
  id: string;
  name: string;
  baseCurrency: string;
  requestedItems: string;
  createdAt: string;
  updatedAt: string;
  documentCount: number;
  supplierCount: number;
}

export interface Issue {
  code: string;
  field?: string;
  message: string;
  severity: "error" | "warning";
}

export interface FieldEvidence {
  kind: "extracted" | "derived" | "inferred";
  original: string | null;
  value: string | null;
  cellId: string | null;
  locator: SourceLocator | null;
  note?: string;
}

export interface LineItem {
  id: string;
  position: number;
  sourceRowId: string;
  description: string | null;
  manufacturer: string | null;
  mpn: string | null;
  supplierCode: string | null;
  ean: string | null;
  quantity: string | null;
  unit: string | null;
  unitRaw: string | null;
  packageSize: string | null;
  packageUnit: string | null;
  unitPrice: string | null;
  priceBasisQuantity: string | null;
  priceBasisUnit: string | null;
  pricePerBaseUnit: string | null;
  totalPrice: string | null;
  currency: string | null;
  vatRate: string | null;
  priceIncludesVat: "excl" | "incl" | null;
  minimumOrderQuantity: string | null;
  deliveryTimeText: string | null;
  deliveryDays: number | null;
  reviewStatus: "ok" | "needs_review";
  issues: Issue[];
  evidence: Record<string, FieldEvidence>;
}

export interface ExtractedOffer {
  id: string;
  supplierNameText: string | null;
  offerDate: string | null;
  validUntil: string | null;
  currency: string | null;
  pricesIncludeVat: "excl" | "incl" | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  reviewStatus: "ok" | "needs_review";
  issues: Issue[];
  evidence: Record<string, FieldEvidence>;
}

export interface Run {
  id: string;
  status: "completed" | "needs_review" | "failed";
  parser: string;
  parserVersion: string;
  provider: string | null;
  model: string | null;
  promptVersion: string | null;
  schemaVersion: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  diagnostics: { llmMs?: number; itemsMethod?: "table" | "model"; [key: string]: unknown };
  warnings: string[];
  startedAt: string;
  finishedAt: string;
}

export interface DocumentDetail {
  terms: import("./commercial/terms").StoredTerm[];
  termHistory: import("./commercial/review").TermEvent[];
  document: RealDocument;
  version: {
    id: string;
    status: VersionStatus;
    errorCode: string | null;
    errorMessage: string | null;
    currentRunId: string | null;
    uploadedAt: string;
    queuedAt: string | null;
    parsingStartedAt: string | null;
    extractingStartedAt: string | null;
    finishedAt: string | null;
  };
  runs: Run[];
  activeJob: { attempts: number; maxAttempts: number; lastError: string | null } | null;
  offer: ExtractedOffer | null;
  items: LineItem[];
  /** Current run's records with human review applied (see src/lib/review.ts). */
  reviewed: ReviewedRecord[];
  reviewHistory: (ReviewEvent & { id: string; sequence: number })[];
  /** Number of review events; sent back with each decision so concurrent edits are detected. */
  reviewRevision: number;
}

export interface ProjectDetail {
  project: RealProject & { description: string; deliveryDeadline: string | null };
  documents: RealDocument[];
  offers: (Pick<ExtractedOffer, "id" | "supplierNameText" | "currency" | "offerDate" | "validUntil" | "pricesIncludeVat" | "paymentTerms" | "deliveryTerms" | "reviewStatus"> & {
    documentId: string | null;
    supplierName: string | null;
    itemCount: number;
    reviewCount: number;
  })[];
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store" });
  } catch {
    throw new ApiError(0, "Server je nedostupný. Zkontrolujte připojení a zkuste to znovu.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, body.error ?? "Požadavek selhal.", body.code);
  return body as T;
}

export const api = {
  createProject: (input: { name: string; baseCurrency: string; description?: string; requestedItems?: string; deliveryDeadline?: string | null }) =>
    request<{ project: RealProject }>("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }).then((r) => r.project),
  upload(projectId: string, file: File, supplierName: string) {
    const form = new FormData();
    form.set("file", file);
    form.set("projectId", projectId);
    form.set("supplierName", supplierName);
    return request<{ document: { id: string } }>("/api/documents", { method: "POST", body: form }).then((r) => r.document);
  },
  reprocess: (documentId: string) => request(`/api/documents/${documentId}/reprocess`, { method: "POST" }),
  review: (documentId: string, input: { runId: string; revision: number; target: string; action: string; field?: string; value?: string | null }) =>
    request<{ revision: number }>(`/api/documents/${documentId}/review`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
  send: <T,>(url: string, method: "POST" | "PUT", input: unknown) =>
    request<T>(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
  matching: <T,>(projectId: string, input: Record<string, unknown>) =>
    request<T>(`/api/projects/${projectId}/matching`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
};

/** Uploads files one by one; one failure does not stop the rest. */
export async function uploadAll(projectId: string, files: { file: File; supplierName: string }[]) {
  const results = [];
  for (const { file, supplierName } of files) {
    try {
      results.push({ file, ok: true as const, id: (await api.upload(projectId, file, supplierName.trim())).id });
    } catch (error) {
      results.push({ file, ok: false as const, message: (error as Error).message });
    }
  }
  return results;
}

/**
 * Fetches JSON and keeps polling while `poll(data)` is true, so processing
 * status updates without a reload. `url = null` skips the request.
 */
export function useApi<T>(url: string | null, poll?: (data: T) => boolean) {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; loading: boolean }>({
    data: null,
    error: null,
    loading: !!url,
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const data = await request<T>(url);
        if (cancelled) return;
        setState({ data, error: null, loading: false });
        if (poll?.(data)) timer = setTimeout(load, 2500);
      } catch (error) {
        if (!cancelled) setState((previous) => ({ data: previous.data, error: error as ApiError, loading: false }));
      }
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `poll` is a predicate; re-running on its identity would restart polling every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tick]);

  return { ...state, reload };
}
