"use client";

import { useSyncExternalStore } from "react";
import type { Currency, DocumentFormat, Review, ReviewOutcome } from "@/lib/domain/types";
import { DEMO_REVIEWER } from "./fixtures/builders";

/** Metadata only. File contents are never stored or parsed in this milestone. */
export interface UploadedDocument {
  id: string;
  projectId: string;
  supplierName: string;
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
}

const STORAGE_KEY = "supplier-intelligence.demo.v1";
const INITIAL: DemoState = { decisions: {}, drafts: [], uploads: [], scenario: "normal" };

const listeners = new Set<() => void>();
let state = INITIAL;
let hydrated = false;

function load() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) state = { ...INITIAL, ...(JSON.parse(stored) as Partial<DemoState>) };
  } catch {
    // Unreadable demo state is disposable: start from the seed data.
  }
}

function update(next: Partial<DemoState>) {
  state = { ...state, ...next };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode or a full quota: the demo keeps working for this session.
  }
  listeners.forEach((listener) => listener());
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
  decide(lineId: string, outcome: ReviewOutcome) {
    const review: Review = { outcome, reviewedBy: DEMO_REVIEWER, reviewedAt: new Date().toISOString() };
    update({ decisions: { ...state.decisions, [lineId]: review } });
  },
  undoDecision(lineId: string) {
    const decisions = { ...state.decisions };
    delete decisions[lineId];
    update({ decisions });
  },
  addDraft(draft: DraftProject, uploads: UploadedDocument[]) {
    update({ drafts: [draft, ...state.drafts], uploads: [...uploads, ...state.uploads] });
  },
  addUploads(uploads: UploadedDocument[]) {
    update({ uploads: [...uploads, ...state.uploads] });
  },
  setScenario(scenario: DemoScenario) {
    update({ scenario });
  },
  reset() {
    update(INITIAL);
  },
};
