import { z } from "zod";
import { describeRule } from "../../lib/commercial/terms.ts";
import { termRevision, type SourceReference } from "./citations.ts";
import type { Passage, retrieveEvidence } from "./documents.ts";

export const ContextBudget = z.object({
  contextLimit: z.number().int().min(1).max(2_000_000),
  reservedTokens: z.number().int().min(0).max(2_000_000),
  evidenceTokens: z.number().int().min(0).max(100_000),
}).strict();

type Evidence = Omit<Awaited<ReturnType<typeof retrieveEvidence>>, "passages" | "possibleConflicts"> & { passages: Passage[]; possibleConflicts?: Awaited<ReturnType<typeof retrieveEvidence>>["possibleConflicts"] };

export function buildContext(evidence: Evidence, budget: z.infer<typeof ContextBudget>, neighbors: Passage[] = []) {
  const limits = ContextBudget.parse(budget);
  const ceiling = Math.max(0, Math.min(limits.evidenceTokens, limits.contextLimit - limits.reservedTokens));
  // UTF-8 bytes give a conservative estimate for the supported byte-based tokenizers.
  const estimate = (text: string) => Buffer.byteLength(text, "utf8");
  const entries: { sources: SourceReference[]; text: string }[] = [];
  const omissions = new Set<string>();
  let estimatedTokens = 0, duplicates = 0, includedChunks = 0;
  function add(text: string, sources: SourceReference[], reason: string) {
    const count = estimate(text) + Number(entries.length > 0);
    if (estimatedTokens + count > ceiling) {
      omissions.add(reason);
      return false;
    }
    entries.push({ text, sources });
    estimatedTokens += count;
    return true;
  }

  const terms = [...evidence.approved, ...evidence.unreviewed];
  const references = new Map(terms.map((term) => [term.id, {
    kind: "term", id: term.id, versionId: term.documentVersionId, revision: termRevision(term),
  } satisfies SourceReference]));
  const possible = evidence.possibleConflicts ?? [];
  // Confirmed and possible conflicts come first and together, so neither side can be cut by the budget alone.
  const conflicting = new Set([...evidence.conflicts.flat(), ...possible.flatMap((p) => p.ids)]);
  const byId = new Map(terms.map((term) => [term.id, term]));
  const termLine = (term: (typeof terms)[number]) => JSON.stringify({
    source: references.get(term.id), status: term.status, type: term.type,
    scope: term.scope, validity: term.validity, rule: term.rule,
    value: describeRule(term.type, term.rule), untrustedQuote: term.source.excerpt, flags: term.flags,
  });
  const conflicts = terms.filter((term) => conflicting.has(term.id));
  if (conflicting.size) add(
    [JSON.stringify({
      potentialConflicts: evidence.conflicts.map((pair) => pair.map((id) => references.get(id))),
      possibleConflicts: possible.map((p) => ({ kind: p.kind, sources: p.ids.map((id) => references.get(id)), note: p.kind === "approved" ? "approved terms contradict each other" : "unreviewed evidence: not a confirmed term, needs human review" })),
    }), ...conflicts.map(termLine)].join("\n"),
    conflicts.map((term) => references.get(term.id)!), "conflict_exceeds_budget",
  );
  for (const term of terms.filter((term) => !conflicting.has(term.id)))
    add(termLine(term), [references.get(term.id)!], "term_exceeds_budget");

  const sections = new Map<string, Passage[]>();
  const seen = new Set<string>();
  for (const passage of [...evidence.passages, ...neighbors]) {
    const identity = JSON.stringify([passage.documentVersionId, passage.contentHash, passage.refs]);
    if (seen.has(identity)) {
      duplicates++;
      continue;
    }
    seen.add(identity);
    const key = JSON.stringify([passage.runId, passage.section, passage.heading]);
    sections.set(key, [...(sections.get(key) ?? []), passage]);
  }
  for (const section of sections.values()) {
    const ordered = section.sort((a, b) => a.ordinal - b.ordinal);
    const sources = ordered.map((p): SourceReference => ({ kind: "passage", id: p.id, versionId: p.documentVersionId }));
    const text = ordered.map((p, index) => JSON.stringify({
      source: sources[index], document: p.documentId, section: p.section, kind: p.kind,
      rows: p.refs, untrustedPassage: p.text,
    })).join("\n");
    if (add(text, sources, "section_exceeds_budget")) includedChunks += ordered.length;
  }
  if (evidence.termLimitReached) omissions.add("term_candidate_limit");
  const retrievedChunks = evidence.passages.length + neighbors.length;
  const missingEvidence = [...evidence.missing];
  const possibleConflicts = possible.flatMap((p) => {
    const [a, b] = p.ids.map((id) => byId.get(id));
    if (!a || !b) return [];
    return [{ kind: p.kind, type: a.type, supplierId: a.supplierId, supplierName: null as string | null,
      terms: [a, b].map((term) => ({ source: references.get(term.id)!, status: term.status, value: describeRule(term.type, term.rule), quote: term.source.excerpt.slice(0, 200) })) }];
  });
  const insufficientEvidence = !!(omissions.size || missingEvidence.length || conflicting.size ||
    (!evidence.approved.length && (!includedChunks || evidence.unreviewed.length)));
  return {
    entries, text: entries.map((entry) => entry.text).join("\n"), missingEvidence, insufficientEvidence,
    potentialConflicts: evidence.conflicts.map((ids) => ids.map((id) => references.get(id))),
    possibleConflicts,
    metrics: {
      retrievedChunks, includedChunks, excludedChunks: retrievedChunks - includedChunks - duplicates,
      duplicates, estimatedTokens, chunkCoverage: seen.size ? includedChunks / seen.size : null,
      truncationReasons: [...omissions],
    },
  };
}
