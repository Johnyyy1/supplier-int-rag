"use client";

import { useSyncExternalStore } from "react";
import type {
  Currency,
  DocumentFormat,
  Review,
  ReviewOutcome,
} from "@/lib/domain/types";
import { getRecords, canDeleteSupplier, validateSupplier } from "../records";
import { DEMO_REVIEWER } from "./fixtures/builders";

/** Metadata only. File contents are never stored or parsed in this milestone. */
export interface UploadedDocument {
  id: string;
  projectId: string;
  supplierName: string;
  supplierId?: string;
  filename: string;
  format: DocumentFormat;
  sizeBytes: number;
  uploadedAt: string;
}

export interface DraftProject {
  id: string;
  name: string;
  baseCurrency: Currency;
  requestedItems: string;
  description?: string;
  deliveryDeadline: string | null;
  createdAt: string;
}

/** Lets a demo walk through states the fixtures can't produce on their own. */
export type DemoScenario = "normal" | "empty" | "loading" | "error";

export interface DemoState {
  decisions: Record<string, Review>;
  drafts: DraftProject[];
  uploads: UploadedDocument[];
  scenario: DemoScenario;
  supplierEdits: Record<string, import("../domain/types").Supplier>;
  removedSuppliers: string[];
}

const STORAGE_KEY = "supplier-intelligence.demo.v1";
const INITIAL: DemoState = {
  decisions: {},
  drafts: [],
  uploads: [],
  scenario: "normal",
  supplierEdits: {},
  removedSuppliers: [],
};

const listeners = new Set<() => void>();
let state = INITIAL;
let hydrated = false;

function load() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored)
      state = { ...INITIAL, ...(JSON.parse(stored) as Partial<DemoState>) };
  } catch {
    // Unreadable demo state is disposable: start from the seed data.
  }
}

function update(next: Partial<DemoState>, strict = false) {
  const merged = { ...state, ...next };
  let persisted = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    if (strict)
      throw new Error(
        "Záznam nelze uložit. Povolte místní úložiště prohlížeče a zkuste to znovu.",
      );
    persisted = false;
    // Private mode or a full quota: the demo keeps working for this session.
  }
  state = merged;
  listeners.forEach((listener) => listener());
  return persisted;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  load();
  return state;
}

export function useDemoState() {
  return useSyncExternalStore(subscribe, getSnapshot, () => INITIAL);
}

export const demoActions = {
  saveSupplier(supplier: import("../domain/types").Supplier) {
    load();
    if (
      Object.keys(validateSupplier(supplier, getRecords(state).suppliers))
        .length
    )
      throw new Error("Neplatné údaje dodavatele.");
    update(
      { supplierEdits: { ...state.supplierEdits, [supplier.id]: supplier } },
      true,
    );
  },
  removeSupplier(id: string) {
    load();
    if (!canDeleteSupplier(id, getRecords(state)))
      throw new Error("Dodavatel má související záznamy.");
    update({ removedSuppliers: [...state.removedSuppliers, id] }, true);
  },
  decide(lineId: string, outcome: ReviewOutcome) {
    const review: Review = {
      outcome,
      reviewedBy: DEMO_REVIEWER,
      reviewedAt: new Date().toISOString(),
    };
    update({ decisions: { ...state.decisions, [lineId]: review } });
  },
  undoDecision(lineId: string) {
    const decisions = { ...state.decisions };
    delete decisions[lineId];
    update({ decisions });
  },
  addDraft(draft: DraftProject, uploads: UploadedDocument[]) {
    update({
      drafts: [draft, ...state.drafts],
      uploads: [...uploads, ...state.uploads],
    });
  },
  addUploads(uploads: UploadedDocument[]) {
    load();
    const records = getRecords(state);
    return update({
      uploads: [
        ...uploads.map((u) => ({
          ...u,
          supplierId:
            u.supplierId ??
            records.suppliers.find(
              (s) =>
                s.name.trim().toLocaleLowerCase("cs") ===
                u.supplierName.trim().toLocaleLowerCase("cs"),
            )?.id,
        })),
        ...state.uploads,
      ],
    });
  },
  setScenario(scenario: DemoScenario) {
    update({ scenario });
  },
  reset() {
    update(INITIAL);
  },
};
