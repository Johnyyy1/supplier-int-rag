import { add, compare, div, mul, sub, trim } from "../../server/pipeline/numbers.ts";
import type { AppliedFact, Charge, Missing, OfferLine, Provenance, Quantity, SupplierOffer, Term } from "../procurement/terms.ts";
import { describeRule, isFact, TYPE_LABEL, type Money, type StoredTerm, type TermType } from "./terms.ts";

/**
 * Conflict-resolution and applicability policy for extracted commercial terms
 * (docs/commercial-terms.md). Pure and deterministic: the same offer, lines,
 * terms and date always give the same engine input.
 *
 *  P1  Only approved or corrected terms are facts. Proposed or changed ones
 *      make the value "pending review"; rejected ones are ignored.
 *  P2  A term outside its validity period on the comparison date is ignored.
 *  P3  Order-level values take terms scoped to the offer, order or shipment of
 *      the same document version, and terms scoped to the whole supplier from
 *      any current document of that supplier in the project. Product-scoped
 *      terms reach only the offer line on their source row. Category and
 *      region scopes cannot be evaluated automatically and stay conditions.
 *  P4  Sources that agree give one fact citing all of them.
 *  P5  Sources that disagree are a conflict: the value is unknown and no
 *      winner is chosen (neither "specific beats general" nor "later beats
 *      earlier" is assumed). A person resolves it by rejecting, correcting or
 *      narrowing a term.
 *  P6  Reviewer-entered offer terms (M2.1) and values read from the offer's
 *      own rows are sources of equal standing.
 *  P7  Anything approved that the engine cannot compute exactly (order-value
 *      discounts, conditional fees, restrictions, exceptions) becomes a
 *      condition that makes affected results conditional, never a silent zero.
 */
export const COMMERCIAL_TERMS_POLICY = "commercial-terms@2026-12-13.1";

const ORDER_SCOPES = new Set(["offer", "order", "shipment", "supplier"]);
/** Types that never change a total or feasibility (cash discounts are optional for the buyer). */
const INFORMATIONAL = new Set<TermType>(["payment_terms", "early_payment_discount"]);
const fmt = (v: string) => trim(v).replace(".", ",");
type Read<T> = { value: T } | { problem: string };
interface Source<T> { value: T; term: StoredTerm }

export function applyCommercialTerms(offer: SupplierOffer, lines: OfferLine[], terms: StoredTerm[], asOf: string): { offer: SupplierOffer; lines: OfferLine[] } {
  const relevant = terms
    .filter((t) => t.documentVersionId === offer.id || (t.scope.level === "supplier" && t.supplierId === offer.supplierId))
    .sort((a, b) => a.documentVersionId.localeCompare(b.documentVersionId) || a.key.localeCompare(b.key));
  if (!relevant.length) return { offer, lines };

  const facts = new Map<string, AppliedFact>();
  const conditions: Missing[] = [];
  const pending = new Map<TermType, StoredTerm[]>();
  const active: StoredTerm[] = [];
  const offerCurrency = offer.currency.state === "known" ? offer.currency.value : null;
  const lineVats = new Set(lines.filter((l) => l.offerId === offer.id && l.vatBasis.state === "known").map((l) => (l.vatBasis as { value: string }).value));
  const offerVat = lineVats.size === 1 ? ([...lineVats][0] as "excl" | "incl") : null;
  const lineRow = new Map(lines.map((l) => [l.id, l.sourceRowId]));
  const reportedPending = new Set<TermType>();

  const fact = (t: StoredTerm, applied: boolean, reason: AppliedFact["reason"], offerLineId?: string) =>
    facts.set(`${t.id}:${offerLineId ?? ""}`, { documentId: t.documentId, termId: t.id, type: t.type, status: t.status, summary: describeRule(t.type, t.rule), scope: t.scope.level, documentVersionId: t.documentVersionId, excerpt: t.source.excerpt, locator: t.source.locator, applied, reason, ...(offerLineId ? { offerLineId } : {}) });
  const condition = (list: StoredTerm[], code: string, impact: Missing["impact"], message: string, extra: Partial<Missing> = {}) =>
    conditions.push({ code, impact, message, offerId: offer.id, termIds: list.map((x) => x.id), ...extra });
  const provenanceOf = (list: StoredTerm[]): Provenance => ({
    kind: "commercial_term", termIds: list.map((t) => t.id), documentVersionIds: [...new Set(list.map((t) => t.documentVersionId))],
    excerpt: list.map((t) => t.source.excerpt).join(" | "), locator: list[0].source.locator,
  });

  for (const t of relevant) {
    if (!isFact(t.status)) {
      fact(t, false, t.status === "rejected" ? "rejected" : "pending_review");
      if (t.status !== "rejected") pending.set(t.type, [...(pending.get(t.type) ?? []), t]);
    } else if (t.validity.until && t.validity.until < asOf) fact(t, false, "expired");
    else if (t.validity.from && t.validity.from > asOf) fact(t, false, "not_yet_valid");
    else if (t.rule.kind === "text" && t.rule.effect === "no_effect") fact(t, false, "information");
    else if (t.scope.level === "category" || t.scope.level === "region") {
      fact(t, false, "unresolved");
      condition([t], "term_scope_unresolved", t.type.endsWith("discount") ? "price" : "feasibility", `Podmínka omezená na ${t.scope.level === "region" ? "oblast" : "kategorii"} „${t.source.excerpt}“ nelze vyhodnotit automaticky.`, t.type.endsWith("discount") ? { mayLower: true } : {});
    } else active.push(t);
  }

  /**
   * One value from several sources under P4–P6. `existing` is what the offer
   * already says (manual terms, header, table row); `existingIsSource` false
   * means it is only used when no term applies.
   */
  function decide<T>(existing: Term<T>, sources: Source<T>[], key: (v: T) => string, label: (v: T) => string, title: string, pendingTypes: TermType[], existingLabel: string, offerLineId?: string): Term<T> {
    if (!sources.length) {
      const waiting = pendingTypes.flatMap((type) => pending.get(type) ?? []).filter((t) => !offerLineId || t.scope.level !== "product" || lineRow.get(offerLineId) === t.scope.sourceRowId);
      if (existing.state === "unknown" && waiting.length) {
        if (!offerLineId) for (const type of pendingTypes) reportedPending.add(type);
        return { state: "unknown", reason: "pending_review", detail: `${title}: v dokumentu navrženo ${waiting.map((t) => describeRule(t.type, t.rule)).join("; ")}, čeká na schválení.` };
      }
      return existing;
    }
    const values = [...(existing.state === "known" ? [{ key: key(existing.value), label: `${label(existing.value)} (${existingLabel})` }] : []), ...sources.map((s) => ({ key: key(s.value), label: label(s.value) }))];
    if (new Set(values.map((v) => v.key)).size > 1) {
      for (const s of sources) fact(s.term, false, "conflict", offerLineId);
      const detail = `${title}: zdroje si odporují (${[...new Set(values.map((v) => v.label))].join(" × ")}). Rozhodněte v kontrole obchodních podmínek.`;
      if (offerLineId) condition(sources.map((s) => s.term), "term_conflict", "feasibility", detail, { offerLineId, reason: "conflicting" });
      return { state: "unknown", reason: "conflicting", detail };
    }
    for (const s of sources) fact(s.term, existing.state !== "known", existing.state === "known" ? "superseded_by_line" : "applied", offerLineId);
    if (existing.state === "known") return existing; // agreeing sources: keep the original evidence
    return { state: "known", value: sources[0].value, provenance: provenanceOf(sources.map((s) => s.term)), inferred: false };
  }

  /** Splits terms into readable sources and recorded problems. */
  function read<T>(list: StoredTerm[], reader: (t: StoredTerm) => Read<T> | null, title: string, impact: Missing["impact"], offerLineId?: string, mayLower = false): Source<T>[] {
    const out: Source<T>[] = [];
    for (const t of list) {
      const r = t.rule.kind === "text" ? { problem: "text nelze převést na hodnotu" } : reader(t);
      if (!r) continue;
      if ("problem" in r) {
        fact(t, false, "unresolved", offerLineId);
        condition([t], "term_unresolved", impact, `${title}: ${r.problem} („${t.source.excerpt}“).`, { ...(offerLineId ? { offerLineId } : {}), ...(mayLower ? { mayLower } : {}) });
      } else out.push({ value: r.value, term: t });
    }
    return out;
  }

  // --- order-level money ---------------------------------------------------------
  const charge = (m: Money, extra = "0"): Read<Charge> => {
    const currency = m.currency ?? offerCurrency;
    if (!currency) return { problem: "měna není známa" };
    if (offerCurrency && currency !== offerCurrency) return { problem: `částka je v ${currency}, nabídka v ${offerCurrency}` };
    const vat = m.vat ?? offerVat;
    if (!vat) return { problem: "není známo, zda částka obsahuje DPH" };
    return { value: { amount: add(m.amount, extra), vat, vatRate: null } };
  };
  const chargeKey = (c: Charge | null) => (c === null || compare(c.amount, "0") === 0 ? "0" : `${trim(c.amount)}|${c.vat}`);
  const chargeLabel = (c: Charge | null) => (c === null ? "žádný" : `${fmt(c.amount)}${offerCurrency ? ` ${offerCurrency}` : ""} ${c.vat === "excl" ? "bez DPH" : "s DPH"}`);
  const orderLevel = (type: TermType) => active.filter((t) => t.type === type && ORDER_SCOPES.has(t.scope.level) && (t.scope.level === "supplier" || t.documentVersionId === offer.id));
  // shortcut: "nad X" (strictly above) is applied as "from X + 0.01" in the offer currency; exact without conversion, conservative with one.
  const gt = (t: StoredTerm) => (t.rule.kind === "threshold" && t.rule.comparator === "gt" ? "0.01" : "0");
  const moneySlot = (existing: Term<Charge | null>, sources: Source<Charge | null>[], title: string, types: TermType[]) =>
    decide(existing, sources, chargeKey, chargeLabel, title, types, "zadáno ručně");

  const deliveryTerms = orderLevel("delivery_fee");
  const deliveryFee = moneySlot(offer.deliveryFee, read<Charge | null>(deliveryTerms, (t) => (t.rule.kind === "charge" ? charge(t.rule.amount) : null), "Doprava", "price"), "Cena dopravy", ["delivery_fee"]);
  // "350 Kč below 10 000 Kč" also says delivery is free from 10 000 Kč.
  const noneOr = (t: StoredTerm, read: () => Read<Charge> | null): Read<Charge | null> | null => (t.rule.kind === "none" ? { value: null } : read());
  const freeSources = [
    ...read<Charge | null>(orderLevel("free_delivery_threshold"), (t) => noneOr(t, () => (t.rule.kind === "threshold" ? charge(t.rule.amount, gt(t)) : null)), "Doprava zdarma", "price"),
    ...read<Charge | null>(deliveryTerms.filter((t) => t.rule.kind === "charge" && t.rule.below), (t) => (t.rule.kind === "charge" && t.rule.below ? charge(t.rule.below) : null), "Doprava zdarma", "price"),
  ];
  const freeDeliveryFrom = moneySlot(offer.freeDeliveryFrom, freeSources, "Doprava zdarma od", ["free_delivery_threshold"]);

  // Order and handling fees are separate charges; the engine has one order-level fee, so they are summed when all are known.
  const feeTerms = [...orderLevel("order_fee"), ...orderLevel("handling_fee")];
  const conditionalFees = feeTerms.filter((t) => t.rule.kind === "charge" && t.rule.below);
  for (const t of conditionalFees) {
    fact(t, false, "unresolved");
    condition([t], "term_unresolved", "price", `Poplatek platí jen pod určitou hodnotou objednávky („${t.source.excerpt}“); výpočet to neumí, náklad je nejistý.`);
  }
  let orderFee = offer.orderFee;
  if (conditionalFees.length) orderFee = { state: "unknown", reason: "ambiguous", detail: "Poplatek za objednávku je podmíněný hodnotou objednávky." };
  else {
    const parts = (["order_fee", "handling_fee"] as const).map((type) => read<Charge | null>(feeTerms.filter((t) => t.type === type), (t) => noneOr(t, () => (t.rule.kind === "charge" ? charge(t.rule.amount) : null)), type === "order_fee" ? "Poplatek za objednávku" : "Manipulační poplatek", "price"));
    const perType = parts.map((sources) => (new Set(sources.map((s) => chargeKey(s.value))).size > 1 ? null : sources[0]));
    if (perType.some((p, i) => p === null && parts[i].length)) orderFee = moneySlot(offer.orderFee, parts.flat(), "Poplatky za objednávku", ["order_fee", "handling_fee"]);
    else {
      const used = perType.filter((p): p is Source<Charge | null> => !!p);
      const vats = new Set(used.flatMap((p) => (p.value ? [p.value.vat] : [])));
      if (vats.size > 1) orderFee = { state: "unknown", reason: "ambiguous", detail: "Poplatky mají různý základ DPH." };
      else if (used.length) {
        const amount = used.reduce((s, p) => add(s, p.value?.amount ?? "0"), "0");
        const sum: Charge | null = compare(amount, "0") === 0 ? null : { amount, vat: [...vats][0], vatRate: null };
        const all = parts.flat();
        orderFee = decide(offer.orderFee, all.length ? [{ value: sum, term: all[0].term }] : [], chargeKey, chargeLabel, "Poplatky za objednávku", ["order_fee", "handling_fee"], "zadáno ručně");
        if (orderFee.state === "known" && orderFee.provenance.kind === "commercial_term") orderFee = { ...orderFee, provenance: provenanceOf(all.map((s) => s.term)) };
        for (const s of all) fact(s.term, orderFee.state === "known", orderFee.state === "known" ? "applied" : "conflict");
      } else orderFee = moneySlot(offer.orderFee, [], "Poplatky za objednávku", ["order_fee", "handling_fee"]);
    }
  }

  const minimumOrderValue = moneySlot(offer.minimumOrderValue, read<Charge | null>(orderLevel("minimum_order_value"), (t) => noneOr(t, () => (t.rule.kind === "threshold" ? charge(t.rule.amount, gt(t)) : null)), "Minimální hodnota objednávky", "feasibility"), "Minimální hodnota objednávky", ["minimum_order_value"]);
  const validUntil = decide(offer.validUntil, read<string>(orderLevel("offer_validity"), (t) => (t.rule.kind === "date" ? { value: t.rule.date } : null), "Platnost", "feasibility"), (v) => v, (v) => v, "Platnost nabídky", ["offer_validity"], "hlavička nabídky");

  // Order-level terms the engine cannot compute exactly.
  for (const t of [...orderLevel("volume_discount"), ...orderLevel("quantity_discount")]) {
    fact(t, false, "unresolved");
    condition([t], "term_unresolved", "price", `Sleva „${t.source.excerpt}“ není v porovnání započtena; nabídka může vyjít levněji.`, { mayLower: true });
  }
  for (const t of ["geographic_restriction", "product_exclusion", "supplier_condition", "stock_limitation"].flatMap((type) => orderLevel(type as TermType)).filter((t) => t.rule.kind === "text")) {
    fact(t, false, "unresolved");
    condition([t], "term_unresolved", "feasibility", `Podmínka „${t.source.excerpt}“ nebyla vyhodnocena; ověřte, zda nákup omezuje.`);
  }
  for (const t of ["payment_terms", "early_payment_discount"].flatMap((type) => orderLevel(type as TermType))) fact(t, false, "information");
  // An approved term whose clause states an exception: the exception may apply. Correcting (restating) the term resolves it.
  for (const t of active.filter((x) => x.flags.includes("exception_present") && x.status === "approved" && x.rule.kind !== "text"))
    condition([t], "term_exception", "price", `Podmínka „${t.source.excerpt}“ uvádí výjimku; ověřte, zda se na tento nákup vztahuje.`);

  // --- line-level terms ------------------------------------------------------------
  const outLines = lines.map((line) => {
    if (line.offerId !== offer.id) return line;
    const forLine = (type: TermType) => active.filter((t) => t.type === type && t.documentVersionId === offer.id && (t.scope.level === "product" ? t.scope.sourceRowId === line.sourceRowId : t.scope.level !== "supplier" && ORDER_SCOPES.has(t.scope.level)));
    const productOnly = (type: TermType) => forLine(type).filter((t) => t.scope.level === "product");
    const lineFact = (t: StoredTerm, applied: boolean, reason: AppliedFact["reason"]) => fact(t, applied, reason, line.id);
    const lineCondition = (t: StoredTerm, code: string, impact: Missing["impact"], message: string, extra: Partial<Missing> = {}) => condition([t], code, impact, message, { offerLineId: line.id, ...extra });
    const basisUnit = line.priceBasis.state === "known" ? line.priceBasis.value.unit : null;
    const next = { ...line };

    next.packaging = decide<Quantity>(line.packaging,
      read<Quantity>(forLine("packaging_requirement"), (t) => (t.rule.kind !== "quantity" ? null : t.rule.unit ? { value: { amount: t.rule.quantity, unit: t.rule.unit } } : { problem: "jednotka balení není uvedena" }), "Balení", "feasibility", line.id),
      (v) => `${trim(v.amount)}|${v.unit}`, (v) => `${fmt(v.amount)} ${v.unit}`, "Balení", ["packaging_requirement"], "řádek nabídky", line.id);
    next.minimumOrder = decide<string>(line.minimumOrder,
      read<string>(forLine("minimum_order_quantity"), (t) => (t.rule.kind !== "quantity" ? null : !t.rule.unit ? { problem: "jednotka minimálního odběru není uvedena" } : t.rule.unit !== line.unit ? { problem: `minimální odběr je v ${t.rule.unit}, řádek v ${line.unit ?? "neznámé jednotce"}` } : { value: t.rule.quantity }), "Minimální odběr", "feasibility", line.id),
      trim, (v) => `${fmt(v)} ${line.unit ?? ""}`.trim(), "Minimální odběr", ["minimum_order_quantity"], "řádek nabídky", line.id);

    const availability = forLine("availability").filter((t) => t.rule.kind === "availability");
    next.availableQuantity = decide<string>(line.availableQuantity,
      read<string>(availability, (t) => {
        if (t.rule.kind !== "availability" || (t.rule.quantity === null && t.rule.status !== "out_of_stock")) return null;
        if (t.rule.status === "out_of_stock") return { value: "0" };
        return t.rule.unit && t.rule.unit === basisUnit ? { value: t.rule.quantity! } : { problem: `dostupnost je v ${t.rule.unit ?? "neuvedené jednotce"}, cena za ${basisUnit ?? "neznámou jednotku"}` };
      }, "Dostupnost", "feasibility", line.id),
      trim, (v) => `${fmt(v)} ${basisUnit ?? ""}`.trim(), "Dostupnost", ["availability"], "zadáno ručně", line.id);
    for (const t of availability) {
      if (t.rule.kind !== "availability" || t.rule.quantity !== null || t.rule.status === "out_of_stock") continue;
      if (t.rule.status === "in_stock") lineFact(t, false, "information");
      else { lineFact(t, false, "unresolved"); lineCondition(t, "term_unresolved", "feasibility", `Dostupnost „${t.source.excerpt}“: množství neuvedeno.`); }
    }
    for (const t of productOnly("stock_limitation").filter((t) => t.rule.kind === "text")) { lineFact(t, false, "unresolved"); lineCondition(t, "term_unresolved", "feasibility", `Omezení zásob „${t.source.excerpt}“.`); }

    // Lead time: calendar days and dates apply; business days depend on holidays and stay informational.
    const lead = forLine("lead_time");
    for (const t of lead.filter((t) => t.rule.kind === "days" && t.rule.dayKind === "business")) lineFact(t, false, "information");
    next.deliveryDays = decide<number>(line.deliveryDays,
      read<number>([...lead.filter((t) => t.rule.kind !== "days" || t.rule.dayKind === "calendar"), ...forLine("delivery_date")], (t) => {
        if (t.rule.kind === "days") return { value: t.rule.days };
        if (t.rule.kind !== "date") return null;
        const days = Math.round((Date.parse(`${t.rule.date}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / 86400000);
        return days >= 0 ? { value: days } : { problem: `datum dodání ${t.rule.date} je před datem porovnání` };
      }, "Dodací lhůta", "feasibility", line.id),
      String, (v) => `${v} dní`, "Dodací lhůta", ["lead_time", "delivery_date"], "řádek nabídky", line.id);

    // A VAT statement fills a missing VAT basis and must agree with a stated one.
    const vatTerms = read<"excl" | "incl">(forLine("vat_treatment"), (t) => (t.rule.kind === "vat" ? { value: t.rule.vat } : null), "DPH", "price", line.id);
    next.vatBasis = decide(line.vatBasis, vatTerms, String, (v) => (v === "excl" ? "bez DPH" : "s DPH"), "DPH", ["vat_treatment"], "řádek nabídky", line.id);
    const rate = vatTerms.find((s) => s.term.rule.kind === "vat" && s.term.rule.rate);
    if (rate && next.vatRate.state !== "known" && next.vatBasis.state === "known") next.vatRate = { state: "known", value: (rate.term.rule as { rate: string }).rate, provenance: provenanceOf([rate.term]), inferred: false };

    // Quantity discounts on this product: percentage tiers become exact unit prices.
    for (const t of productOnly("quantity_discount")) {
      const rule = t.rule;
      const price = line.unitPrice.state === "known" ? line.unitPrice.value : null;
      if (rule.kind !== "discount" || !rule.fromQuantity || !price || !basisUnit || rule.fromQuantity.unit !== basisUnit) {
        lineFact(t, false, "unresolved");
        lineCondition(t, "term_unresolved", "price", `Množstevní sleva „${t.source.excerpt}“ není započtena (${rule.kind === "discount" && rule.fromQuantity ? `hranice v ${rule.fromQuantity.unit ?? "neuvedené jednotce"}, cena za ${basisUnit ?? "neznámou jednotku"}` : "chybí množstevní hranice nebo cena"}).`, { mayLower: true });
        continue;
      }
      const unitPrice = div(mul(price, sub("100", rule.percent)), "100", 6);
      const clash = next.discounts.find((d) => compare(d.fromQuantity, rule.fromQuantity!.quantity) === 0);
      if (clash && compare(clash.unitPrice, unitPrice) !== 0) {
        next.discounts = next.discounts.filter((d) => d !== clash);
        lineFact(t, false, "conflict");
        lineCondition(t, "term_conflict", "price", `Množstevní cena od ${fmt(rule.fromQuantity.quantity)} ${basisUnit}: zdroje si odporují (${fmt(clash.unitPrice)} × ${fmt(unitPrice)}); stupeň není započten.`, { reason: "conflicting", mayLower: true });
        continue;
      }
      if (!clash) next.discounts = [...next.discounts, { fromQuantity: rule.fromQuantity.quantity, unitPrice, provenance: provenanceOf([t]) }];
      lineFact(t, true, "applied");
    }
    for (const t of ["volume_discount", "product_exclusion", "supplier_condition", "geographic_restriction"].flatMap((type) => productOnly(type as TermType))) {
      lineFact(t, false, "unresolved");
      lineCondition(t, "term_unresolved", t.type === "volume_discount" ? "price" : "feasibility", `Podmínka u produktu „${t.source.excerpt}“ nebyla vyhodnocena.`, t.type === "volume_discount" ? { mayLower: true } : {});
    }
    return next;
  });

  // Unreviewed proposals are not facts, but the result must not look verified while one could change it.
  for (const t of [...pending.values()].flat()) {
    if (INFORMATIONAL.has(t.type) || reportedPending.has(t.type) || t.status === "rejected") continue;
    const message = `${TYPE_LABEL[t.type]}: návrh „${t.source.excerpt}“ čeká na kontrolu a ve výpočtu není.`;
    const extra = { reason: "pending_review" as const, ...(t.type.endsWith("discount") ? { mayLower: true } : {}) };
    if (t.scope.level === "product") {
      const line = lines.find((l) => l.offerId === offer.id && l.sourceRowId === t.scope.sourceRowId && t.documentVersionId === offer.id);
      if (line) condition([t], "term_pending", "feasibility", message, { offerLineId: line.id, ...extra });
    } else if (t.documentVersionId === offer.id || t.scope.level === "supplier") condition([t], "term_pending", "feasibility", message, extra);
  }

  // Terms no rule consumed, e.g. product-scoped terms whose row is not an offer line of this request.
  for (const t of active) if (![...facts.values()].some((f) => f.termId === t.id)) fact(t, false, "not_applicable");

  return {
    offer: {
      ...offer, deliveryFee, freeDeliveryFrom, orderFee, minimumOrderValue, validUntil,
      conditions: [...new Map(conditions.map((m) => [`${m.code}:${m.offerLineId ?? ""}:${(m.termIds ?? []).join(",")}:${m.message}`, m])).values()],
      commercialTerms: { policy: COMMERCIAL_TERMS_POLICY, facts: [...facts.values()] },
    },
    lines: outLines,
  };
}
