import { currentProductSource } from "../retrieval/products.ts";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { EVIDENCE_FIELD, type ReviewedRecord } from "../../lib/review.ts";
import { classifyAgainstMembers, identityKey, normalizeProduct, POLICY, representation, REPRESENTATION_VERSION, type Classification, type NormalizedProduct, type ProductInput } from "../../lib/matching/engine.ts";
import { summarizeCalls, type AiCallRecord } from "../ai/client.ts";
import type { Embedder } from "../ai/embeddings.ts";
import { ProviderError } from "../ai/core.ts";
import { getDb, schema, type Db } from "../db/client.ts";
import { trim } from "../pipeline/numbers.ts";
import { isUuid, listDocuments, RequestError, reviewOverlay } from "../records.ts";
import { indexEmbeddings, retrieve, type Channel } from "../retrieval/products.ts";
import { enqueueMatching, finishRun, ownsRun, type MatchingRun } from "./jobs.ts";

/**
 * Product matching for one project's offers against the workspace catalog.
 *
 *  1. sources   read reviewed offer lines (plain snapshot read, no locks)
 *  2. catalog   upsert supplier products by identity key; give new ones a provisional canonical product
 *  3. index     embed products whose representation or model changed (semantic channel only)
 *  4. compute   retrieve candidates, classify by evidence, decide automatic outcomes — outside any transaction
 *  5. commit    re-check the sources fingerprint and each row's state under locks, then write
 *
 * Only `system` outcomes are ever recomputed. Human decisions stand until a
 * human reopens them; a change of identity fields creates a new supplier
 * product, so a decision never silently carries to different evidence.
 */

const { supplierProducts: sp, products, matchCandidates: mc, matchDecisions: md, matchingRuns: runs, productEmbeddings: pe, suppliers, projects } = schema;
type Reader = Pick<Db, "select" | "execute">;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface MatchingConfig { topK: number; batchSize: number; channels: Record<Channel, boolean>; embedder: Embedder | null; signal?: AbortSignal }
export const matchingConfig = (embedder: Embedder | null, overrides: Partial<MatchingConfig> = {}): MatchingConfig =>
  ({ topK: 10, batchSize: 200, channels: { identifier: true, lexical: true, semantic: !!embedder }, embedder, ...overrides });

/** Consistent multi-statement read without locks. */
export const readSnapshot = <T>(db: Db, fn: (tx: Tx) => Promise<T>) => db.transaction(fn, { isolationLevel: "repeatable read", accessMode: "read only" });

// --- 1. sources -------------------------------------------------------------

export interface SourceLine {
  input: ProductInput;
  key: string;
  source: { projectId: string; documentId: string; versionId: string; runId: string; sourceRowId: string };
  filename: string;
  supplierName: string;
  record: ReviewedRecord;
  evidence: Record<string, unknown>;
}

const trustedField = (record: ReviewedRecord, issues: { field?: string }[], field: string) => {
  const f = record.fields[field];
  if (!f || f.value === null || f.state === "changed") return false;
  return f.approved || (["extracted", "derived"].includes(f.kind) && !issues.some((i) => i.field === (EVIDENCE_FIELD[field] ?? field)));
};

/** Reviewed offer lines of the project's current runs, as product inputs. */
export async function projectSources(db: Reader, workspaceId: string, projectId: string) {
  const docs = await listDocuments(workspaceId, { projectId }, db);
  const overlay = await reviewOverlay(db, workspaceId, docs.map((d) => ({ versionId: d.versionId, runId: d.currentRunId })));
  const lines: SourceLine[] = [];
  for (const doc of docs) {
    const state = overlay.get(doc.versionId);
    if (!state || !doc.currentRunId) continue;
    for (const item of state.items) {
      const record = state.records.find((r) => r.target === item.sourceRowId)!;
      const v = (f: string) => record.fields[f]?.value ?? null;
      if (!v("description")) continue;
      const trusted = (f: string) => trustedField(record, item.issues, f);
      const input: ProductInput = {
        supplierId: doc.supplierId, description: v("description")!, manufacturer: v("manufacturer"), mpn: v("mpn"), ean: v("ean"), supplierCode: v("supplierCode"),
        packaging: v("packageSize") && v("packageUnit") ? `${trim(v("packageSize")!)} ${v("packageUnit")}` : null,
        trusted: { description: trusted("description"), manufacturer: trusted("manufacturer"), mpn: trusted("mpn"), ean: trusted("ean") },
      };
      lines.push({ input, key: identityKey(input), source: { projectId, documentId: doc.id, versionId: doc.versionId, runId: doc.currentRunId, sourceRowId: item.sourceRowId }, filename: doc.filename, supplierName: doc.supplierName, record, evidence: item.evidence });
    }
  }
  const stamp = docs.map((d) => [d.id, d.versionId, d.currentRunId, d.status, overlay.get(d.versionId)?.revision ?? 0]).sort();
  return {
    lines,
    docs,
    overlay,
    fingerprint: createHash("sha256").update(JSON.stringify([POLICY, stamp])).digest("hex"),
    processing: docs.some((d) => ["uploaded", "queued", "parsing", "extracting"].includes(d.status)),
  };
}

// --- 2. catalog -------------------------------------------------------------

/**
 * Inserts unseen supplier products (ON CONFLICT DO NOTHING takes no lock on
 * existing rows), then, under id-ordered row locks, refreshes their evidence
 * and gives each new one a provisional canonical product of its own.
 */
export async function syncCatalog(db: Db, workspaceId: string, lines: SourceLine[]) {
  const unique = [...new Map(lines.map((l) => [`${l.input.supplierId}:${l.key}`, l])).values()]
    .sort((a, b) => a.input.supplierId.localeCompare(b.input.supplierId) || a.key.localeCompare(b.key));
  if (!unique.length) return new Map<string, string>();
  const values = unique.map((l) => {
    const normalized = normalizeProduct(l.input);
    return {
      workspaceId, supplierId: l.input.supplierId, identityKey: l.key, representationVersion: REPRESENTATION_VERSION,
      description: l.input.description, manufacturer: l.input.manufacturer ?? null, mpn: l.input.mpn ?? null, gtin: l.input.ean ?? null, supplierCode: l.input.supplierCode ?? null,
      normalizedText: normalized.text, representation: representation(l.input, normalized), category: normalized.category, normalized, source: l.source,
    };
  });
  await db.insert(sp).values(values).onConflictDoNothing();
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: sp.id, identityKey: sp.identityKey, supplierId: sp.supplierId, productId: sp.productId, normalized: sp.normalized, source: sp.source })
      .from(sp).where(and(eq(sp.workspaceId, workspaceId), inArray(sp.identityKey, values.map((v) => v.identityKey)))).orderBy(sp.id).for("update");
    const ids = new Map<string, string>();
    for (const row of rows) {
      const value = values.find((v) => v.identityKey === row.identityKey && v.supplierId === row.supplierId);
      if (!value) continue;
      ids.set(`${row.supplierId}:${row.identityKey}`, row.id);
      let productId = row.productId;
      if (!productId) {
        [{ id: productId }] = await tx.insert(products).values({ workspaceId, name: value.description, category: value.category, manufacturer: value.manufacturer, mpn: value.mpn, gtin: value.gtin, createdBy: "system" }).returning({ id: products.id });
      }
      if (productId !== row.productId || JSON.stringify(row.normalized) !== JSON.stringify(value.normalized) || JSON.stringify(row.source) !== JSON.stringify(value.source))
        await tx.update(sp).set({ productId, normalized: value.normalized, source: value.source, representation: value.representation, updatedAt: new Date() }).where(eq(sp.id, row.id));
    }
    return ids;
  });
}

// --- 4. compute -------------------------------------------------------------

export interface Candidate { productId: string; rank: number; channels: Record<string, number | null>; classification: Classification; rejected: boolean }
interface Target { id: string; supplierId: string; description: string; productId: string; status: string; matchedBy: string | null; normalized: NormalizedProduct }
export interface Outcome {
  target: Target;
  status: "pending" | "auto_linked" | "distinct";
  /** null = needs a new provisional product (it left a product other members still share). */
  productId: string | null;
  candidates: Candidate[];
  /** Members of the linked product the decision was checked against (complete linkage). */
  checkedMembers: string[];
}

/**
 * Whether a candidate is worth a person's time: found by identifier, close in wording, or sharing
 * a stated specification. Similarity alone (e.g. a semantic neighbour) never opens a review.
 * shortcut: 0.5 trigram threshold chosen on the dev split only; revisit with a larger labelled set.
 */
const SPECIFIC = new Set(["type", "conductors", "section", "current", "poles", "curve", "capacity", "dimensions", "diameter", "power", "voltage", "ip", "mpn"]);
export const plausible = (c: Candidate) =>
  c.channels.identifier != null || (c.channels.lexicalScore ?? 0) >= 0.5 || c.classification.comparisons.some((x) => x.outcome === "equal" && SPECIFIC.has(x.attribute));

export async function computeMatches(db: Reader, workspaceId: string, targets: Target[], config: MatchingConfig) {
  // shortcut: loads the workspace catalog into memory; page by product when a workspace exceeds ~100k supplier products.
  const catalog = await db.select({ id: sp.id, productId: sp.productId, normalized: sp.normalized }).from(sp).where(and(eq(sp.workspaceId, workspaceId), sql`${sp.productId} is not null`, currentProductSource));
  const membership = new Map(catalog.map((c) => [c.id, c.productId!]));
  const normalizedOf = new Map(catalog.map((c) => [c.id, c.normalized]));
  const membersOf = (productId: string, except?: string) => [...membership].filter(([id, p]) => p === productId && id !== except).map(([id]) => id);
  const decisions = await db.select({ s: md.supplierProductId, p: md.productId, action: md.action }).from(md).where(eq(md.workspaceId, workspaceId)).orderBy(asc(md.sequence));
  const lastOnPair = new Map(decisions.filter((d) => d.p && ["confirm", "reject"].includes(d.action)).map((d) => [`${d.s}:${d.p}`, d.action]));
  const vectors = config.channels.semantic && config.embedder
    ? new Map((await db.select({ id: pe.supplierProductId, embedding: pe.embedding }).from(pe).where(and(eq(pe.workspaceId, workspaceId), eq(pe.modelKey, config.embedder.key), inArray(pe.supplierProductId, targets.map((t) => t.id))))).map((r) => [r.id, r.embedding]))
    : new Map<string, number[]>();

  const outcomes: Outcome[] = [];
  for (const target of targets) {
    const ranked = await retrieve(db, {
      workspaceId, supplierId: target.supplierId, supplierProductId: target.id, normalizedText: target.normalized.text, keys: target.normalized.keys,
      category: target.normalized.category, requireCurrentSource: true, embedding: vectors.get(target.id) ?? null, modelKey: config.embedder?.key ?? null,
    }, config.topK * 3, config.channels);
    const current = membership.get(target.id) ?? target.productId;
    const byProduct = new Map<string, (typeof ranked)[number]>();
    for (const hit of ranked) {
      const productId = membership.get(hit.supplierProductId);
      // "new:…" products only exist once this batch commits; they cannot be candidates yet.
      if (!productId || productId.startsWith("new:") || byProduct.has(productId) || !membersOf(productId, target.id).length) continue;
      byProduct.set(productId, hit);
    }
    const candidates: Candidate[] = [...byProduct].slice(0, config.topK).map(([productId, hit], index) => ({
      productId, rank: index + 1,
      channels: { identifier: hit.ranks.identifier ?? null, lexical: hit.ranks.lexical ?? null, semantic: hit.ranks.semantic ?? null, lexicalScore: hit.scores.lexical ?? null, semanticScore: hit.scores.semantic ?? null, fused: hit.fused },
      classification: classifyAgainstMembers(target.normalized, membersOf(productId, target.id).map((id) => normalizedOf.get(id)!)),
      rejected: lastOnPair.get(`${target.id}:${productId}`) === "reject",
    }));
    const open = candidates.filter((c) => !c.rejected && c.classification.verdict !== "incompatible" && plausible(c));
    const verified = open.filter((c) => c.classification.verdict === "verified");
    const sharesCurrent = membersOf(current, target.id).length > 0;
    let outcome: Outcome;
    if (verified.length === 1) outcome = { target, status: "auto_linked", productId: verified[0].productId, candidates, checkedMembers: membersOf(verified[0].productId, target.id) };
    // Leaving a shared product (a revoked automatic link) needs a product of its own.
    else outcome = { target, status: open.length ? "pending" : "distinct", productId: sharesCurrent ? null : current, candidates, checkedMembers: [] };
    if (outcome.productId) membership.set(target.id, outcome.productId);
    else membership.set(target.id, `new:${target.id}`);
    normalizedOf.set(target.id, target.normalized);
    outcomes.push(outcome);
  }
  return outcomes;
}

// --- 5. commit + job --------------------------------------------------------

export async function commitMatches(db: Db, run: MatchingRun, fingerprint: string, outcomes: Outcome[], diagnostics: Record<string, unknown>, cursor: string | null) {
  return db.transaction(async (tx) => {
    if (!(await ownsRun(tx, run))) return "lost" as const;
    const now = await projectSources(tx, run.workspaceId, run.projectId);
    if (now.fingerprint !== fingerprint) {
      await finishRun(tx, run, { fingerprint: null, diagnostics: { ...diagnostics, discarded: "sources_changed" } });
      await enqueueMatching(tx, run.workspaceId, run.projectId);
      return "discarded" as const;
    }
    // Lock order: matching_runs (above) → supplier_products → products, each by ascending id.
    const ids = outcomes.map((o) => o.target.id).sort();
    const locked = ids.length ? await tx.select({ id: sp.id, status: sp.matchStatus, productId: sp.productId, matchedBy: sp.matchedBy }).from(sp).where(inArray(sp.id, ids)).orderBy(sp.id).for("update") : [];
    const targetsOf = [...new Set(outcomes.flatMap((o) => (o.status === "auto_linked" && o.productId ? [o.productId] : [])))].sort();
    if (targetsOf.length) await tx.select({ id: products.id }).from(products).where(inArray(products.id, targetsOf)).orderBy(products.id).for("update");
    let skipped = 0;
    for (const o of outcomes) {
      const row = locked.find((r) => r.id === o.target.id);
      // A person decided, or another run changed it, since this run read it: leave it to the next run.
      if (!row || row.status !== o.target.status || row.productId !== o.target.productId || row.matchedBy !== o.target.matchedBy) { skipped++; continue; }
      let { status, productId } = o;
      if (status === "auto_linked") {
        // Read inside the transaction, after earlier outcomes of this batch: compute applied them in the same order.
        const actual = (await tx.select({ id: sp.id }).from(sp).where(and(eq(sp.productId, productId!), sql`${sp.id} <> ${o.target.id}`))).map((m) => m.id).sort();
        if (JSON.stringify(actual) !== JSON.stringify([...o.checkedMembers].sort())) { status = "pending"; productId = o.target.productId; }
      }
      if (!productId) {
        [{ id: productId }] = await tx.insert(products).values({ workspaceId: run.workspaceId, name: o.target.description, category: o.target.normalized.category, createdBy: "system" }).returning({ id: products.id });
      }
      await tx.delete(mc).where(eq(mc.supplierProductId, o.target.id));
      if (o.candidates.length)
        await tx.insert(mc).values(o.candidates.map((c) => ({ workspaceId: run.workspaceId, runId: run.id, supplierProductId: o.target.id, productId: c.productId, rank: c.rank, channels: c.channels, verdict: c.classification.verdict, comparisons: c.classification.comparisons, explanation: c.classification.explanation, policy: POLICY })));
      if (status === o.target.status && productId === o.target.productId && o.target.matchedBy === "system") continue;
      await tx.update(sp).set({ matchStatus: status, productId, matchedBy: "system", matchPolicy: POLICY, matchedAt: new Date(), updatedAt: new Date() }).where(eq(sp.id, o.target.id));
      const linked = o.candidates.find((c) => c.productId === productId);
      const action = status === "auto_linked" ? "auto_link" : status === "distinct" ? "distinct" : o.target.status === "auto_linked" ? "reopen" : null;
      if (action)
        await tx.insert(md).values({ workspaceId: run.workspaceId, supplierProductId: o.target.id, productId, action, actor: "system", policy: POLICY, runId: run.id,
          reason: action === "auto_link" ? linked!.classification.explanation : action === "distinct" ? "Žádný slučitelný kandidát v katalogu." : "Automatická vazba už nesplňuje pravidla identity.",
          evidence: { comparisons: linked?.classification.comparisons ?? [], channels: linked?.channels ?? null, members: o.checkedMembers } });
    }
    await finishRun(tx, run, { fingerprint, diagnostics: { ...diagnostics, skipped } });
    if (cursor) await enqueueMatching(tx, run.workspaceId, run.projectId, 0, cursor); // continuation goes to the back of the queue
    return "committed" as const;
  });
}

/** One bounded batch of a claimed run. Throws on failure; the caller decides retry (failRun). */
export async function runMatchingJob(run: MatchingRun, config: MatchingConfig, db: Db = getDb()) {
  const started = performance.now();
  const sources = await readSnapshot(db, (tx) => projectSources(tx, run.workspaceId, run.projectId));
  const catalogStart = performance.now();
  const keys = await syncCatalog(db, run.workspaceId, sources.lines);
  const calls: AiCallRecord[] = [];
  const diagnostics: Record<string, unknown> = { policy: POLICY, lines: sources.lines.length, supplierProducts: keys.size, catalogMs: Math.round(performance.now() - catalogStart) };
  const channels = { ...config.channels };
  if (channels.semantic && config.embedder) {
    try {
      diagnostics.indexing = await indexEmbeddings(db, config.embedder, run.workspaceId, { limit: 2000, signal: config.signal, calls });
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      // Degrade to identifier + lexical for this run and say so; the next run retries indexing.
      channels.semantic = false;
      diagnostics.semanticUnavailable = error.code;
    }
  }
  diagnostics.channels = Object.entries(channels).filter(([, on]) => on).map(([name]) => name);
  diagnostics.embeddingModel = channels.semantic ? config.embedder!.key : null;
  const projectIds = [...keys.values()];
  const rows = projectIds.length ? await db.select({ id: sp.id, supplierId: sp.supplierId, description: sp.description, productId: sp.productId, status: sp.matchStatus, matchedBy: sp.matchedBy, normalized: sp.normalized }).from(sp)
    .where(and(inArray(sp.id, projectIds), or(isNull(sp.matchedBy), eq(sp.matchedBy, "system")), run.cursor ? gt(sp.id, run.cursor) : undefined))
    .orderBy(sp.id).limit(config.batchSize + 1) : [];
  const batch = rows.slice(0, config.batchSize) as Target[];
  const computeStart = performance.now();
  const outcomes = await computeMatches(db, run.workspaceId, batch, { ...config, channels });
  Object.assign(diagnostics, {
    evaluated: batch.length, computeMs: Math.round(performance.now() - computeStart), totalMs: Math.round(performance.now() - started),
    outcomes: Object.fromEntries(["auto_linked", "pending", "distinct"].map((s) => [s, outcomes.filter((o) => o.status === s).length])),
    ai: calls.length ? summarizeCalls(calls) : null,
  });
  return commitMatches(db, run, sources.fingerprint, outcomes, diagnostics, rows.length > config.batchSize ? batch.at(-1)!.id : null);
}

// --- reads (no locks) -------------------------------------------------------

export async function getMatching(workspaceId: string, projectId: string, db: Db = getDb()) {
  if (!isUuid(projectId)) throw new RequestError(404, "Projekt neexistuje.");
  return readSnapshot(db, async (tx) => {
    const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, projectId)));
    if (!project) throw new RequestError(404, "Projekt neexistuje.");
    const sources = await projectSources(tx, workspaceId, projectId);
    const [latest] = await tx.select().from(runs).where(and(eq(runs.workspaceId, workspaceId), eq(runs.projectId, projectId))).orderBy(desc(runs.createdAt), desc(runs.id)).limit(1);
    const [lastDone] = await tx.select({ fingerprint: runs.fingerprint, finishedAt: runs.finishedAt, result: runs.result }).from(runs)
      .where(and(eq(runs.workspaceId, workspaceId), eq(runs.projectId, projectId), eq(runs.status, "succeeded"), sql`${runs.fingerprint} is not null`)).orderBy(desc(runs.finishedAt)).limit(1);
    const keys = [...new Set(sources.lines.map((l) => l.key))];
    const rows = keys.length ? await tx.select().from(sp).where(and(eq(sp.workspaceId, workspaceId), inArray(sp.identityKey, keys))) : [];
    const ids = rows.map((r) => r.id);
    const candidates = ids.length ? await tx.select().from(mc).where(and(eq(mc.workspaceId, workspaceId), inArray(mc.supplierProductId, ids))).orderBy(asc(mc.rank)) : [];
    const productIds = [...new Set([...rows.map((r) => r.productId), ...candidates.map((c) => c.productId)].filter((id): id is string => !!id))];
    const productRows = productIds.length ? await tx.select().from(products).where(and(eq(products.workspaceId, workspaceId), inArray(products.id, productIds))) : [];
    const memberRows = productIds.length ? await tx.select({ id: sp.id, productId: sp.productId, description: sp.description, supplierCode: sp.supplierCode, manufacturer: sp.manufacturer, mpn: sp.mpn, gtin: sp.gtin, source: sp.source, supplier: suppliers.name, attributes: sql<NormalizedProduct["attributes"]>`${sp.normalized} -> 'attributes'` })
      .from(sp).innerJoin(suppliers, eq(suppliers.id, sp.supplierId)).where(and(eq(sp.workspaceId, workspaceId), inArray(sp.productId, productIds), currentProductSource)) : [];
    const history = ids.length ? await tx.select().from(md).where(and(eq(md.workspaceId, workspaceId), inArray(md.supplierProductId, ids))).orderBy(asc(md.sequence)) : [];
    const product = (id: string | null) => {
      const p = productRows.find((r) => r.id === id);
      const members = memberRows.filter((m) => m.productId === id);
      return p && members.length ? { id: p.id, name: p.name, category: p.category, members } : null;
    };
    const items = rows.map((row) => {
      const lines = sources.lines.filter((l) => l.key === row.identityKey && l.input.supplierId === row.supplierId);
      const lastOnPair = (productId: string) => history.findLast((h) => h.supplierProductId === row.id && h.productId === productId && ["confirm", "reject"].includes(h.action))?.action;
      return {
        id: row.id, description: row.description, manufacturer: row.manufacturer, mpn: row.mpn, gtin: row.gtin, supplierCode: row.supplierCode,
        supplier: lines[0]?.supplierName ?? null, category: row.category, attributes: row.normalized.attributes,
        status: row.matchStatus, matchedBy: row.matchedBy, matchedAt: row.matchedAt, policy: row.matchPolicy, productId: row.productId,
        product: product(row.productId),
        offers: lines.map((l) => ({ ...l.source, filename: l.filename, unitPrice: l.record.fields.unitPrice?.value ?? null, currency: l.record.fields.currency?.value ?? null, priceBasisQuantity: l.record.fields.priceBasisQuantity?.value ?? null, priceBasisUnit: l.record.fields.priceBasisUnit?.value ?? null, packaging: l.input.packaging ?? null, trusted: l.input.trusted, evidence: l.evidence })),
        candidates: candidates.filter((c) => c.supplierProductId === row.id).flatMap((c) => {
          const candidate = product(c.productId);
          return candidate ? [{ ...c, product: candidate, rejected: lastOnPair(c.productId) === "reject" }] : [];
        }),
        history: history.filter((h) => h.supplierProductId === row.id),
      };
    });
    const unevaluated = keys.length - rows.length + rows.filter((r) => r.matchStatus === "unmatched").length;
    return {
      run: latest ? { id: latest.id, status: latest.status, attempts: latest.attempts, lastError: latest.lastError, createdAt: latest.createdAt, finishedAt: latest.finishedAt } : null,
      lastResult: lastDone?.result ?? null,
      stale: !!lastDone && lastDone.fingerprint !== sources.fingerprint,
      processing: sources.processing,
      policy: POLICY,
      summary: { offerLines: sources.lines.length, products: rows.length, unevaluated, ...Object.fromEntries(["pending", "auto_linked", "confirmed", "distinct"].map((s) => [s, rows.filter((r) => r.matchStatus === s).length])) },
      items: items.sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || a.description.localeCompare(b.description, "cs")),
    };
  });
}

// --- human decisions ----------------------------------------------------------

export const MatchDecisionInput = z.object({
  supplierProductId: z.uuid(),
  action: z.enum(["confirm", "reject", "distinct", "reopen"]),
  productId: z.uuid().optional(),
  reason: z.string().trim().min(1).max(2000),
  /** Optimistic check: the state the reviewer saw. */
  expected: z.object({ status: z.enum(schema.MATCH_STATUSES), productId: z.uuid().nullable() }).strict(),
}).strict();

/** Lock order: supplier_products → products, then the matching trigger as the last write. */
export async function decideMatch(workspaceId: string, actor: string, projectId: string, raw: unknown, db: Db = getDb()) {
  const parsed = MatchDecisionInput.safeParse(raw);
  if (!parsed.success) throw new RequestError(400, "Neplatné rozhodnutí.");
  const input = parsed.data;
  if (!isUuid(projectId)) throw new RequestError(404, "Projekt neexistuje.");
  if ((input.action === "confirm" || input.action === "reject") !== !!input.productId) throw new RequestError(400, "Rozhodnutí o kandidátovi vyžaduje produkt.");
  return db.transaction(async (tx) => {
    const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, projectId)));
    if (!project) throw new RequestError(404, "Projekt neexistuje.");
    // A confirmation also settles the target product's pending members, so their rows are locked
    // together with this one, in ascending id order like the matching commit.
    const memberIds = input.action === "confirm" ? (await tx.select({ id: sp.id }).from(sp).where(and(eq(sp.workspaceId, workspaceId), eq(sp.productId, input.productId!)))).map((r) => r.id) : [];
    await tx.select({ id: sp.id }).from(sp).where(and(eq(sp.workspaceId, workspaceId), inArray(sp.id, [input.supplierProductId, ...memberIds]))).orderBy(sp.id).for("update");
    const [row] = await tx.select().from(sp).where(and(eq(sp.workspaceId, workspaceId), eq(sp.id, input.supplierProductId)));
    if (!row) throw new RequestError(404, "Produkt neexistuje.");
    if (row.matchStatus !== input.expected.status || row.productId !== input.expected.productId) throw new RequestError(409, "Párování se mezitím změnilo. Obnovte stránku.");
    const decision = { workspaceId, supplierProductId: row.id, actor, policy: POLICY, reason: input.reason };
    let candidate: typeof mc.$inferSelect | undefined;
    if (input.productId) {
      [candidate] = await tx.select().from(mc).where(and(eq(mc.supplierProductId, row.id), eq(mc.productId, input.productId)));
      if (!candidate) throw new RequestError(404, "Kandidát neexistuje.");
    }
    if (input.action === "confirm") {
      await tx.select({ id: products.id }).from(products).where(eq(products.id, input.productId!)).for("update");
      const members = await tx.select({ id: sp.id, normalized: sp.normalized, matchStatus: sp.matchStatus }).from(sp).where(and(eq(sp.productId, input.productId!), sql`${sp.id} <> ${row.id}`));
      if (!members.length) throw new RequestError(409, "Produkt už nemá žádné nabídky. Obnovte stránku.");
      const check = classifyAgainstMembers(row.normalized, members.map((m) => m.normalized));
      // People may resolve missing or unverified evidence, never a verified technical conflict.
      if (check.verdict === "incompatible") throw new RequestError(409, `${check.explanation} Opravte nejprve zdrojové údaje.`);
      await tx.update(sp).set({ productId: input.productId!, matchStatus: "confirmed", matchedBy: actor, matchPolicy: POLICY, matchedAt: new Date(), updatedAt: new Date() }).where(eq(sp.id, row.id));
      await tx.insert(md).values({ ...decision, productId: input.productId!, action: "confirm", evidence: { comparisons: check.comparisons, channels: candidate!.channels, members: members.length } });
      // The reviewer confirmed equivalence with every member shown; members still waiting for a
      // decision are settled with it (otherwise the next run would move them out of their own product).
      const settled = members.filter((m) => memberIds.includes(m.id) && (m.matchStatus === "pending" || m.matchStatus === "unmatched"));
      if (settled.length) {
        await tx.update(sp).set({ matchStatus: "confirmed", matchedBy: actor, matchPolicy: POLICY, matchedAt: new Date(), updatedAt: new Date() }).where(inArray(sp.id, settled.map((m) => m.id)));
        await tx.insert(md).values(settled.map((m) => ({ ...decision, supplierProductId: m.id, productId: input.productId!, action: "confirm" as const, reason: `Potvrzeno spolu s „${row.description}“: ${input.reason}`, evidence: { confirmedWith: row.id } })));
      }
    } else if (input.action === "reject") {
      await tx.insert(md).values({ ...decision, productId: input.productId!, action: "reject", evidence: { comparisons: candidate!.comparisons, channels: candidate!.channels } });
      if (row.productId === input.productId) {
        const [own] = await tx.insert(products).values({ workspaceId, name: row.description, category: row.category, manufacturer: row.manufacturer, mpn: row.mpn, gtin: row.gtin, createdBy: actor }).returning({ id: products.id });
        await tx.update(sp).set({ productId: own.id, matchStatus: "pending", matchedBy: "system", matchedAt: new Date(), updatedAt: new Date() }).where(eq(sp.id, row.id));
      }
    } else if (input.action === "distinct") {
      const [other] = await tx.select({ id: sp.id }).from(sp).where(and(eq(sp.productId, row.productId!), sql`${sp.id} <> ${row.id}`)).limit(1);
      let productId = row.productId!;
      if (other) [{ id: productId }] = await tx.insert(products).values({ workspaceId, name: row.description, category: row.category, manufacturer: row.manufacturer, mpn: row.mpn, gtin: row.gtin, createdBy: actor }).returning({ id: products.id });
      await tx.update(sp).set({ productId, matchStatus: "distinct", matchedBy: actor, matchPolicy: POLICY, matchedAt: new Date(), updatedAt: new Date() }).where(eq(sp.id, row.id));
      await tx.insert(md).values({ ...decision, productId, action: "distinct", evidence: {} });
    } else {
      await tx.update(sp).set({ matchStatus: "pending", matchedBy: null, matchedAt: new Date(), updatedAt: new Date() }).where(eq(sp.id, row.id));
      await tx.insert(md).values({ ...decision, productId: row.productId, action: "reopen", evidence: {} });
    }
    await enqueueMatching(tx, workspaceId, projectId);
    return { ok: true };
  });
}
