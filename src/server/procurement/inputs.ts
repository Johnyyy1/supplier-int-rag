import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { applyCommercialTerms } from "../../lib/commercial/resolve.ts";
import { CALCULATION_POLICY, standardScenarios } from "../../lib/procurement/engine.ts";
import { SOLVER_VERSION } from "../../lib/procurement/solver.ts";
import type { Charge, Currency, EngineInput, MatchState, OfferLine, Provenance, SupplierOffer, Term } from "../../lib/procurement/terms.ts";
import { EVIDENCE_FIELD, type ReviewedRecord } from "../../lib/review.ts";
import { formatLocator } from "../../lib/format.ts";
import { schema, type Db } from "../db/client.ts";
import { projectSources } from "../matching/service.ts";
import { BASE_UNITS, CURRENCIES, type BaseUnit } from "../pipeline/units.ts";
import type { FieldEvidence } from "../pipeline/types.ts";
import { loadTerms } from "../commercial/store.ts";
import { latestOfferTerms, type ChargeInput } from "./offer-terms.ts";
import type { getRequest } from "./requests.ts";

/**
 * Builds the engine input for one request version from the database: reviewed
 * offer lines, their product identity, reviewer-entered commercial terms. All
 * values carry provenance; nothing is defaulted. The result is a pure value
 * that is stored with the comparison, so a rerun can be checked byte for byte.
 */

const { supplierProducts: sp, matchDecisions: md, matchCandidates: mc } = schema;
type Reader = Pick<Db, "select" | "execute">;
type Snapshot = NonNullable<Awaited<ReturnType<typeof getRequest>>>;

/** Server solver budget: exact answers on realistic requests, bounded worst case per scenario. */
export const SERVER_SOLVER = { timeLimitMs: 1000, nodeLimit: 2_000_000, maxAlternatives: 5, version: SOLVER_VERSION };

export const pragueDate = (at = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(at);

const unknownTerm = <T,>(): Term<T> => ({ state: "unknown", reason: "not_stated" });

function fieldTerm<T>(versionId: string, record: ReviewedRecord, evidence: Record<string, FieldEvidence>, field: string, parse: (v: string) => T | null): Term<T> {
  const f = record.fields[field];
  if (!f || f.value === null) return unknownTerm();
  // The source changed after a review decision: the old decision no longer applies and nobody has confirmed the new value.
  if (f.state === "changed") return { state: "unknown", reason: "ambiguous" };
  const value = parse(f.value);
  if (value === null) return { state: "unknown", reason: "unreadable" };
  const ev = evidence[EVIDENCE_FIELD[field] ?? field];
  // A corrected value comes from the reviewer; an approved one still comes from its source cell.
  const provenance: Provenance = f.state === "corrected"
    ? { kind: "review", documentVersionId: versionId, field, actor: f.actor, reviewedAt: f.reviewedAt }
    : { kind: "cell", documentVersionId: versionId, cellId: ev?.cellId ?? null, text: ev?.original ?? null, locator: ev?.locator ? formatLocator(ev.locator) : null };
  return { state: "known", value, provenance, inferred: f.kind === "inferred" };
}

const asUnit = (v: string) => ((BASE_UNITS as readonly string[]).includes(v) ? (v as BaseUnit) : null);
const asCurrency = (v: string) => ((CURRENCIES as readonly string[]).includes(v) ? (v as Currency) : null);
const asVat = (v: string) => (v === "excl" || v === "incl" ? v : null);
const asDecimal = (v: string) => (/^\d+(\.\d+)?$/.test(v) ? v : null);
const asDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const asInt = (v: string) => (/^\d+$/.test(v) ? Number(v) : null);

function quantityTerm(versionId: string, record: ReviewedRecord, evidence: Record<string, FieldEvidence>, amountField: string, unitField: string) {
  const amount = fieldTerm(versionId, record, evidence, amountField, asDecimal);
  const unit = fieldTerm(versionId, record, evidence, unitField, asUnit);
  if (amount.state !== "known" || unit.state !== "known") return unknownTerm<{ amount: string; unit: BaseUnit }>();
  return { ...amount, value: { amount: amount.value, unit: unit.value }, inferred: amount.inferred || unit.inferred } as Term<{ amount: string; unit: BaseUnit }>;
}

function chargeTerm(input: ChargeInput | undefined, terms: { id: string; actor: string; note: string } | undefined): Term<Charge | null> {
  if (!input || !terms || input.state === "unknown") return unknownTerm();
  const provenance: Provenance = { kind: "offer_terms", offerTermsId: terms.id, actor: terms.actor, note: terms.note };
  return { state: "known", value: input.state === "none" ? null : { amount: input.amount, vat: input.vat, vatRate: input.vatRate }, provenance, inferred: false };
}

export async function buildEngineInput(db: Reader, workspaceId: string, snapshot: Snapshot, asOf: string) {
  const { request, current } = snapshot;
  const payload = current.payload;
  const sources = await projectSources(db, workspaceId, request.projectId);
  const requested = new Set(payload.lines.map((l) => l.productId));

  const keys = [...new Set(sources.lines.map((l) => l.key))];
  const spRows = keys.length ? await db.select({ id: sp.id, supplierId: sp.supplierId, identityKey: sp.identityKey, productId: sp.productId, status: sp.matchStatus, normalized: sp.normalized })
    .from(sp).where(and(eq(sp.workspaceId, workspaceId), inArray(sp.identityKey, keys))) : [];
  const spOf = new Map(spRows.map((r) => [`${r.supplierId}:${r.identityKey}`, r]));
  const open = spRows.filter((r) => r.status === "pending" || r.status === "unmatched").map((r) => r.id);
  // Similarity candidates are shown only to explain why an offer was excluded; they never make a line eligible.
  const candidates = open.length && requested.size ? await db.select({ supplierProductId: mc.supplierProductId, productId: mc.productId, explanation: mc.explanation })
    .from(mc).where(and(eq(mc.workspaceId, workspaceId), inArray(mc.supplierProductId, open), inArray(mc.productId, [...requested]), ne(mc.verdict, "incompatible"))) : [];
  const relevant = spRows.filter((r) => (r.productId && requested.has(r.productId)) || candidates.some((c) => c.supplierProductId === r.id));
  const decisions = new Map<string, { id: string; action: string }>();
  if (relevant.length) {
    const rows = await db.select({ id: md.id, supplierProductId: md.supplierProductId, action: md.action }).from(md)
      .where(and(eq(md.workspaceId, workspaceId), inArray(md.supplierProductId, relevant.map((r) => r.id)))).orderBy(desc(md.sequence));
    for (const row of rows) if (!decisions.has(row.supplierProductId)) decisions.set(row.supplierProductId, row);
  }

  const docs = sources.docs.filter((d) => d.currentRunId && sources.overlay.has(d.versionId));
  const terms = await latestOfferTerms(db, workspaceId, docs.map((d) => d.versionId));
  const extracted = await loadTerms(db, workspaceId, docs.map((d) => ({ runId: d.currentRunId!, documentVersionId: d.versionId, documentId: d.id, supplierId: d.supplierId })));
  const offers: SupplierOffer[] = [];
  const lines: OfferLine[] = [];
  for (const doc of docs) {
    const state = sources.overlay.get(doc.versionId)!;
    const header = state.records.find((r) => r.target === "offer")!;
    const headerEvidence = (state.offer.evidence ?? {}) as Record<string, FieldEvidence>;
    const t = terms.get(doc.versionId);
    const offerLines = sources.lines.filter((l) => l.source.versionId === doc.versionId).flatMap((source): OfferLine[] => {
      const row = spOf.get(`${source.input.supplierId}:${source.key}`);
      const matches: { productId: string; state: MatchState; explanation: string | null }[] = [];
      if (row?.productId && requested.has(row.productId)) matches.push({ productId: row.productId, state: row.status, explanation: null });
      if (row) for (const c of candidates.filter((c) => c.supplierProductId === row.id && c.productId !== row.productId)) matches.push({ productId: c.productId, state: "candidate", explanation: c.explanation });
      if (!matches.length) return [];
      const ev = source.evidence as Record<string, FieldEvidence>;
      const record = source.record;
      const v = doc.versionId;
      const lineTerms = t?.terms.lines[source.source.sourceRowId];
      const termsProvenance: Provenance | null = t ? { kind: "offer_terms", offerTermsId: t.id, actor: t.actor, note: t.note } : null;
      const own = <T,>(field: string, parse: (x: string) => T | null, fallbackField?: string) => {
        const term = fieldTerm(v, record, ev, field, parse);
        return term.state === "unknown" && fallbackField ? fieldTerm(v, header, headerEvidence, fallbackField, parse) : term;
      };
      const decision = row ? decisions.get(row.id) : undefined;
      return matches.map((m) => ({
        id: `${v}:${source.source.sourceRowId}${m.state === "candidate" ? `:candidate:${m.productId}` : ""}`,
        offerId: v, sourceRowId: source.source.sourceRowId, supplierProductId: row?.id ?? null, productId: m.productId,
        match: { state: m.state, provenance: { kind: "match_decision", decisionId: m.state === "candidate" ? null : decision?.id ?? null, status: m.state }, explanation: m.explanation },
        approved: record.approved, description: source.input.description,
        attributes: Object.fromEntries(Object.entries(row?.normalized.attributes ?? {}).map(([k, a]) => [k, { value: a.value, trusted: a.trusted }])),
        unit: fieldTerm(v, record, ev, "unit", asUnit).state === "known" ? asUnit(record.fields.unit!.value!) : null,
        unitPrice: own("unitPrice", asDecimal),
        priceBasis: quantityTerm(v, record, ev, "priceBasisQuantity", "priceBasisUnit"),
        currency: own("currency", asCurrency, "currency"),
        vatBasis: own("priceIncludesVat", asVat, "pricesIncludeVat"),
        vatRate: own("vatRate", asDecimal),
        packaging: quantityTerm(v, record, ev, "packageSize", "packageUnit"),
        minimumOrder: own("minimumOrderQuantity", asDecimal),
        deliveryDays: own("deliveryDays", asInt),
        availableQuantity: lineTerms?.availableQuantity && termsProvenance ? { state: "known", value: lineTerms.availableQuantity, provenance: termsProvenance, inferred: false } : unknownTerm(),
        discounts: termsProvenance ? (lineTerms?.discounts ?? []).map((d) => ({ ...d, provenance: termsProvenance })) : [],
      }));
    });
    if (!offerLines.length) continue;
    const resolved = applyCommercialTerms({
      id: doc.versionId, documentId: doc.id, runId: doc.currentRunId!, supplierId: doc.supplierId, supplierName: doc.supplierName, filename: doc.filename,
      approved: header.approved,
      currency: fieldTerm(doc.versionId, header, headerEvidence, "currency", asCurrency),
      validUntil: fieldTerm(doc.versionId, header, headerEvidence, "validUntil", asDate),
      deliveryFee: chargeTerm(t?.terms.deliveryFee, t), freeDeliveryFrom: chargeTerm(t?.terms.freeDeliveryFrom, t),
      orderFee: chargeTerm(t?.terms.orderFee, t), minimumOrderValue: chargeTerm(t?.terms.minimumOrderValue, t),
      offerTermsId: t?.id ?? null,
      deliveryTermsText: header.fields.deliveryTerms?.value ?? null, paymentTermsText: header.fields.paymentTerms?.value ?? null,
    }, offerLines, extracted, asOf);
    offers.push(resolved.offer);
    lines.push(...resolved.lines);
  }
  offers.sort((a, b) => a.id.localeCompare(b.id));
  lines.sort((a, b) => a.id.localeCompare(b.id));

  const input: EngineInput = {
    policy: CALCULATION_POLICY, asOf,
    request: { id: request.id, versionId: current.id, version: current.version, projectId: request.projectId, name: current.name, ...payload },
    offers, lines,
    scenarios: standardScenarios(payload, []),
    solver: SERVER_SOLVER,
  };
  return { input, processing: sources.processing };
}
