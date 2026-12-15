import type { TermStatus, TermValue } from "./terms.ts";

export interface TermEvent {
  sequence: number;
  termKey: string;
  basis: string;
  action: "approve" | "correct" | "reject" | "reopen";
  value: TermValue | null;
  note: string;
  actor: string;
  createdAt: Date | string;
}

export interface TermReview {
  status: TermStatus;
  /** Reviewer's value for corrected terms, otherwise null (the proposal stands). */
  value: TermValue | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
}

/**
 * Review state of one term proposal from its decision history (any order).
 * The latest decision applies only while the proposal's basis is the one the
 * reviewer saw; after reprocessing changed the term it is "changed" and needs
 * a new decision. Reopening returns a term to "proposed".
 */
export function termReview(basis: string, events: TermEvent[]): TermReview {
  const latest = events.reduce<TermEvent | null>((a, e) => (!a || e.sequence > a.sequence ? e : a), null);
  if (!latest || latest.action === "reopen") return { status: "proposed", value: null, reviewedBy: null, reviewedAt: null, note: null };
  const who = { reviewedBy: latest.actor, reviewedAt: new Date(latest.createdAt).toISOString(), note: latest.note || null };
  if (latest.basis !== basis) return { status: "changed", value: null, ...who };
  if (latest.action === "correct") return { status: "corrected", value: latest.value, ...who };
  return { status: latest.action === "approve" ? "approved" : "rejected", value: null, ...who };
}
