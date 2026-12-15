import { add, ceilDiv, compare, div, fixed, fromMinor, mul, sub, toMinor, trim } from "../../server/pipeline/numbers.ts";
import { solve, type Assignment, type Problem, type SolverOffer, type SolverOption, type SolverResult } from "./solver.ts";
import type {
  Allocation, Amount, Charge, ComparisonResult, Currency, EngineInput, Evidence, Exclusion, ExclusionCode, LineOption, LineResult,
  Missing, OfferLine, Provenance, RequestLine, Saving, ScenarioResult, ScenarioSpec, SupplierOffer, SupplierResult, Term,
} from "./terms.ts";

/**
 * Procurement decision engine. Pure, deterministic and free of any model:
 * the same EngineInput always yields the same ComparisonResult (no clock,
 * no randomness, no I/O), which is what makes stored comparisons reproducible.
 *
 * Money: exact decimals. Every line total is one exact rational expression
 * (quantity × price × VAT factor × exchange rate ÷ basis) rounded once, half
 * away from zero, to 0.01; order-level charges likewise. Totals are sums of
 * those rounded amounts. Unknown values are never zero: they make an amount
 * unknown and are listed with their impact.
 */
export const CALCULATION_POLICY = "procurement@2026-12-13.1";

const ELIGIBLE_MATCH = new Set(["confirmed", "auto_linked", "distinct"]);
const MATCH_MESSAGE: Record<string, string> = {
  pending: "Shoda produktu čeká na potvrzení v párování.",
  unmatched: "Řádek ještě nebyl spárován s produktem.",
  candidate: "Jen kandidát podle podobnosti; shoda produktu nebyla potvrzena.",
};

export const ASSUMPTIONS = [
  "Každý řádek požadavku se nakupuje celý od jedné nabídky (bez dělení množství mezi dodavatele).",
  "Nakupované množství se zaokrouhluje nahoru na celá balení a na minimální odběr; na vyšší množstevní stupeň se navýší jen jako samostatná varianta, pokud tím klesne cena řádku.",
  "Nad rámec balení, minimálního odběru a množstevních stupňů se množství nenavyšuje (ani kvůli minimální hodnotě objednávky nebo dopravě zdarma).",
  "Součet řádku se počítá jedním přesným výrazem a zaokrouhluje jednou na 0,01 (polovina od nuly). Stejně poplatky a prahy objednávky.",
  "Neznámé podmínky nejsou nula. Ověřený výsledek používá jen nabídky se známými cenami a podmínkami; dolní mez s neznámými nezápornými náklady na nule slouží jen ke kontrole, zda by neznámé údaje mohly pořadí změnit.",
  "Neuvedené balení znamená prodej v libovolném množství cenové jednotky.",
  "Dva dokumenty téhož dodavatele jsou samostatné objednávky se samostatnými poplatky.",
  "Minimální hodnota objednávky a hranice dopravy zdarma se porovnávají s hodnotou zboží v měně a základu DPH porovnání.",
  "Platnost nabídek a dodací lhůty se posuzují k datu porovnání.",
];

// --- helpers -----------------------------------------------------------------

const knownAmount = (value: string): Amount => ({ state: "known", value });
const unknownAmount = (...missing: string[]): Amount => ({ state: "unknown", missing });
const fmt = (value: string) => trim(value).replace(".", ",");
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const termValue = <T,>(t: Term<T>): T | undefined => (t.state === "known" ? t.value : undefined);

interface Factor { num: string; den: string; steps: string[]; missing: string[]; lowerNum: string | null; lowerDen: string | null }

/**
 * Multiplier from a stated amount (currency, VAT basis) to the comparison
 * currency and basis, as an exact fraction. `lower*` is a valid lower bound
 * when only a VAT rate for net → gross is missing (gross ≥ net).
 */
function conversion(input: EngineInput, currency: Currency | undefined, vat: "excl" | "incl" | undefined, vatRate: string | undefined): Factor {
  const f: Factor = { num: "1", den: "1", steps: [], missing: [], lowerNum: null, lowerDen: null };
  const target = input.request.priceBasis;
  let vatKnown = true;
  if (vat === undefined) { f.missing.push("vat_basis_unknown"); vatKnown = false; }
  else if (vat === "excl" && target === "gross") {
    if (vatRate === undefined) { f.missing.push("vat_rate_unknown"); vatKnown = false; f.lowerNum = "1"; f.lowerDen = "1"; }
    else { f.num = mul(f.num, add("100", vatRate)); f.den = mul(f.den, "100"); f.steps.push(`+ DPH ${fmt(vatRate)} %`); }
  } else if (vat === "incl" && target === "net") {
    if (vatRate === undefined) { f.missing.push("vat_rate_unknown"); vatKnown = false; }
    else { f.num = mul(f.num, "100"); f.den = mul(f.den, add("100", vatRate)); f.steps.push(`bez DPH ${fmt(vatRate)} %`); }
  }
  if (currency === undefined) f.missing.push("currency_unknown");
  else if (currency !== input.request.currency) {
    const rate = input.request.exchangeRates.find((r) => r.from === currency && r.to === input.request.currency);
    if (!rate) f.missing.push("currency_no_rate");
    else {
      f.num = mul(f.num, rate.rate);
      if (f.lowerNum) f.lowerNum = mul(f.lowerNum, rate.rate);
      f.steps.push(`× kurz ${fmt(rate.rate)} ${currency}/${input.request.currency} (${rate.source}, ${rate.asOf})`);
    }
  }
  if (vatKnown) { f.lowerNum = null; f.lowerDen = null; }
  return f;
}

/** A supplier charge in the comparison currency and basis. Known null (explicitly none) is 0. */
function convertCharge(input: EngineInput, offer: SupplierOffer, term: Term<Charge | null>, code: string): { amount: Amount; lower: string | null } {
  if (term.state === "unknown") return { amount: unknownAmount(code), lower: "0" };
  if (term.value === null) return { amount: knownAmount("0.00"), lower: "0.00" };
  const charge = term.value;
  const f = conversion(input, termValue(offer.currency), charge.vat, charge.vatRate ?? undefined);
  if (f.missing.length) {
    const lower = f.lowerNum && !f.missing.includes("currency_no_rate") && !f.missing.includes("currency_unknown") ? fixed(div(mul(charge.amount, f.lowerNum), f.lowerDen!, 2)) : "0";
    return { amount: unknownAmount(...f.missing.map((m) => `${code}:${m}`)), lower };
  }
  return { amount: knownAmount(fixed(div(mul(charge.amount, f.num), f.den, 2))), lower: null };
}

const missing = (code: string, impact: Missing["impact"], message: string, offerId: string, extra: Partial<Missing> = {}): Missing => {
  const m: Missing = { code, impact, message, offerId, ...extra };
  // An extracted-terms detail ("sources disagree", "proposal waits for review") replaces the generic text's ending.
  if (extra.reason && (extra as { detail?: string }).detail) m.message = `${message} ${(extra as { detail?: string }).detail}`;
  delete (m as { detail?: string }).detail;
  return m;
};
/** Reason and detail of an unknown term, when it is unknown because of extracted commercial terms (M2.2). */
const why = (t: Term<unknown>): Partial<Missing> =>
  t.state === "unknown" && (t.reason === "conflicting" || t.reason === "pending_review") ? ({ reason: t.reason, detail: t.detail } as Partial<Missing>) : {};

const MISSING_TEXT: Record<string, string> = {
  vat_basis_unknown: "Není známo, zda cena obsahuje DPH.",
  vat_rate_unknown: "Chybí sazba DPH potřebná k převodu ceny.",
  currency_unknown: "Chybí měna.",
  currency_no_rate: "Chybí kurz pro převod měny.",
};

// --- options ---------------------------------------------------------------------

interface Built { options: LineOption[]; exclusion: Exclusion | null }

function buildOptions(input: EngineInput, line: RequestLine, offerLine: OfferLine, offer: SupplierOffer): Built {
  const reasons: Exclusion["reasons"] = [];
  const reject = (code: ExclusionCode, message: string) => reasons.push({ code, message });
  const req = input.request;
  if (req.excludedSupplierIds.includes(offer.supplierId)) reject("supplier_excluded", "Dodavatel je v požadavku vyloučen.");
  if (offerLine.productId !== line.productId || !ELIGIBLE_MATCH.has(offerLine.match.state))
    reject("match_not_confirmed", `${MATCH_MESSAGE[offerLine.match.state] ?? "Shoda produktu není potvrzena."}${offerLine.match.explanation ? ` ${offerLine.match.explanation}` : ""}`);
  if (!offerLine.approved) reject("line_not_approved", "Řádek nabídky není schválený v kontrole extrakce.");
  if (!offer.approved) reject("offer_not_approved", "Hlavička nabídky (měna, platnost, DPH) není schválená.");
  const validUntil = termValue(offer.validUntil);
  if (validUntil !== undefined && validUntil < input.asOf) reject("offer_expired", `Platnost nabídky skončila ${validUntil}.`);
  const price = termValue(offerLine.unitPrice);
  const basis = termValue(offerLine.priceBasis);
  if (price === undefined) reject("price_missing", "Cena není uvedena.");
  if (basis === undefined || compare(basis.amount, "0") <= 0) reject("price_missing", "Není známo, k jakému množství se cena vztahuje.");
  const currency = termValue(offerLine.currency) ?? termValue(offer.currency);
  if (currency === undefined) reject("currency_unknown", "Měna ceny není známa.");
  else if (currency !== req.currency && !req.exchangeRates.some((r) => r.from === currency && r.to === req.currency))
    reject("currency_no_rate", `Cena je v ${currency}, porovnání v ${req.currency} a požadavek neuvádí kurz se zdrojem a datem.`);

  // Units: f = request units per price-basis unit; inc = purchase increment; moq in request units.
  const packaging = termValue(offerLine.packaging);
  let f: string | null = null;
  if (basis) {
    if (basis.unit === line.unit) f = "1";
    else if (basis.unit === "bal" && packaging && packaging.unit === line.unit) f = packaging.amount;
    else reject("unit_incompatible", `Cena je za ${basis.unit}, požadavek v ${line.unit}${basis.unit === "bal" ? " a obsah balení v této jednotce není uveden" : ""}.`);
  }
  let inc: string | null = null;
  if (packaging) {
    if (packaging.unit === line.unit) inc = packaging.amount;
    else reject("unit_incompatible", `Balení je uvedeno v ${packaging.unit}, požadavek v ${line.unit}.`);
  }
  let moq: string | null = null;
  const minimum = termValue(offerLine.minimumOrder);
  if (minimum !== undefined) {
    if (offerLine.unit === line.unit) moq = minimum;
    else if (offerLine.unit === "bal" && packaging?.unit === line.unit) moq = mul(minimum, packaging.amount);
    else reject("unit_incompatible", `Minimální odběr je v ${offerLine.unit ?? "neznámé jednotce"}, požadavek v ${line.unit}.`);
  }
  for (const spec of line.specifications) {
    const attribute = offerLine.attributes[spec.attribute];
    if (!attribute || !attribute.trusted) reject("spec_unverified", `Parametr ${spec.attribute} = ${spec.value} nelze u nabídky ověřit.`);
    else if (attribute.value.trim().toLowerCase() !== spec.value.trim().toLowerCase()) reject("spec_mismatch", `Parametr ${spec.attribute}: nabídka ${attribute.value}, požadováno ${spec.value}.`);
  }
  const days = termValue(offerLine.deliveryDays);
  if (line.requiredBy && days !== undefined && addDays(input.asOf, days) > line.requiredBy)
    reject("late_delivery", `Dodání za ${days} dní (${addDays(input.asOf, days)}) nestihne termín ${line.requiredBy}.`);

  const exclusion = (): Built => ({ options: [], exclusion: { requestLineId: line.id, offerLineId: offerLine.id, offerId: offer.id, supplierId: offer.supplierId, description: offerLine.description, reasons } });
  if (reasons.length) return exclusion();

  // Candidate purchase quantities: the base (MOQ, whole packages) and every discount tier above it.
  const roundUp = (q: string) => (inc ? mul(ceilDiv(q, inc), inc) : q);
  const base = roundUp(moq && compare(moq, line.quantity) > 0 ? moq : line.quantity);
  const tiers = [...offerLine.discounts].sort((a, b) => compare(a.fromQuantity, b.fromQuantity));
  const quantities = [base];
  for (const t of tiers) {
    const q = roundUp(mul(t.fromQuantity, f!));
    if (compare(q, base) > 0 && !quantities.some((x) => compare(x, q) === 0)) quantities.push(q);
  }
  const available = termValue(offerLine.availableQuantity);
  const allowed = quantities.filter((q) => available === undefined || compare(div(q, f!, 6), available) <= 0);
  if (!allowed.length) {
    reject("insufficient_availability", `Dostupné množství ${fmt(available!)} ${basis!.unit} nestačí na ${fmt(base)} ${line.unit}.`);
    return exclusion();
  }

  const vat = termValue(offerLine.vatBasis);
  const vatRate = termValue(offerLine.vatRate);
  const conv = conversion(input, currency, vat, vatRate);
  const evidence: Evidence[] = [
    { label: "Cena", provenance: (offerLine.unitPrice as { provenance: Provenance }).provenance, value: price! },
    { label: "Cena za", provenance: (offerLine.priceBasis as { provenance: Provenance }).provenance, value: `${fmt(basis!.amount)} ${basis!.unit}` },
    { label: "Shoda produktu", provenance: offerLine.match.provenance, value: offerLine.match.state },
  ];
  for (const [label, term] of [["Měna", offerLine.currency], ["DPH", offerLine.vatBasis], ["Sazba DPH", offerLine.vatRate], ["Balení", offerLine.packaging], ["Minimální odběr", offerLine.minimumOrder], ["Dostupnost", offerLine.availableQuantity], ["Dodání (dny)", offerLine.deliveryDays]] as const)
    if (term.state === "known") evidence.push({ label, provenance: term.provenance, value: typeof term.value === "object" ? `${fmt((term.value as { amount: string }).amount)} ${(term.value as { unit: string }).unit}` : String(term.value) });
  for (const d of tiers) evidence.push({ label: `Množstevní cena od ${fmt(d.fromQuantity)}`, provenance: d.provenance, value: d.unitPrice });

  const notes: Missing[] = [];
  if (validUntil === undefined) notes.push(missing("validity_unknown", "feasibility", why(offer.validUntil).reason ? "Platnost nabídky není jednoznačná." : "Nabídka neuvádí platnost.", offer.id, { offerLineId: offerLine.id, requestLineId: line.id, ...why(offer.validUntil) }));
  if (line.requiredBy && days === undefined) notes.push(missing("delivery_time_unknown", "feasibility", `Dodací lhůta není známa; termín ${line.requiredBy} nelze ověřit.`, offer.id, { offerLineId: offerLine.id, requestLineId: line.id }));
  if (available === undefined) notes.push(missing("availability_unknown", "info", "Dostupné množství není uvedeno.", offer.id, { offerLineId: offerLine.id, requestLineId: line.id }));
  if (!packaging) notes.push(missing("packaging_not_stated", "info", "Balení neuvedeno; počítá se s prodejem po cenové jednotce.", offer.id, { offerLineId: offerLine.id, requestLineId: line.id }));
  for (const m of conv.missing) notes.push(missing(m, "price", MISSING_TEXT[m] ?? m, offer.id, { offerLineId: offerLine.id, requestLineId: line.id }));

  const options = allowed.map((q): LineOption => {
    const qBasis = div(q, f!, 6);
    const tier = tiers.filter((t) => compare(t.fromQuantity, qBasis) <= 0).at(-1) ?? null;
    const p = tier?.unitPrice ?? price!;
    const den = mul(mul(basis!.amount, f!), conv.den);
    const known = !conv.missing.length;
    const total = known ? fixed(div(mul(mul(q, p), conv.num), den, 2)) : null;
    const lowerBound = !known && conv.lowerNum ? fixed(div(mul(mul(q, p), conv.lowerNum), mul(mul(basis!.amount, f!), conv.lowerDen!), 2)) : null;
    const surplus = sub(q, line.quantity);
    const implications: string[] = [];
    if (inc) implications.push(`Balení po ${fmt(inc)} ${line.unit}: ${fmt(ceilDiv(q, inc))} bal.`);
    if (moq && compare(moq, line.quantity) > 0) implications.push(`Minimální odběr ${fmt(moq)} ${line.unit}.`);
    if (tier) implications.push(`Množstevní cena od ${fmt(tier.fromQuantity)} ${basis!.unit}: ${fmt(tier.unitPrice)} ${currency}.`);
    if (compare(surplus, "0") > 0) implications.push(`Nakoupí se o ${fmt(surplus)} ${line.unit} více, než je požadováno.`);
    const steps = [
      `${fmt(p)} ${currency} za ${fmt(basis!.amount)} ${basis!.unit}${f !== "1" ? ` (= ${fmt(mul(basis!.amount, f!))} ${line.unit})` : ""}`,
      ...conv.steps,
      known ? `${fmt(q)} ${line.unit} → ${fmt(total!)} ${req.currency} ${req.priceBasis === "net" ? "bez DPH" : "s DPH"}` : "Součet nelze spočítat: chybí údaj.",
    ];
    return {
      key: `${line.id}|${offerLine.id}|${q}`,
      requestLineId: line.id, offerLineId: offerLine.id, offerId: offer.id, supplierId: offer.supplierId,
      original: { unitPrice: price!, basisQuantity: basis!.amount, basisUnit: basis!.unit, currency: currency!, vat: vat ?? null, vatRate: vatRate ?? null, packaging: packaging ?? null, minimumOrder: minimum ?? null, tier: tier?.fromQuantity ?? null },
      requested: line.quantity, quantity: q, surplus, packages: inc ? ceilDiv(q, inc) : null,
      unitPrice: known ? knownAmount(div(mul(p, conv.num), den, 6)) : unknownAmount(...conv.missing),
      total: known ? knownAmount(total!) : unknownAmount(...conv.missing),
      lowerBound, implications, steps, missing: notes, evidence,
    };
  });
  return { options, exclusion: null };
}

// --- order-level terms per offer ------------------------------------------------

interface OfferTerms {
  delivery: { amount: Amount; lower: string | null };
  freeFrom: { amount: Amount | null; lower: string | null }; // amount null = no threshold
  orderFee: { amount: Amount; lower: string | null };
  minimumOrder: { amount: Amount; lower: string | null };
  missing: Missing[];
}

function offerTerms(input: EngineInput, offer: SupplierOffer): OfferTerms {
  const delivery = convertCharge(input, offer, offer.deliveryFee, "delivery_fee_unknown");
  const free = offer.freeDeliveryFrom.state === "known" && offer.freeDeliveryFrom.value === null ? { amount: null, lower: null } : convertCharge(input, offer, offer.freeDeliveryFrom, "free_delivery_unknown");
  const orderFee = convertCharge(input, offer, offer.orderFee, "order_fee_unknown");
  const minimumOrder = convertCharge(input, offer, offer.minimumOrderValue, "minimum_order_value_unknown");
  const out: Missing[] = [];
  const describe: Record<string, [string, Missing["impact"]]> = {
    delivery_fee_unknown: ["Cena dopravy není známa.", "price"],
    free_delivery_unknown: ["Není známo, od jaké hodnoty je doprava zdarma.", "price"],
    order_fee_unknown: ["Poplatky za objednávku nejsou známy.", "price"],
    minimum_order_value_unknown: ["Minimální hodnota objednávky není známa.", "feasibility"],
  };
  const deliveryMatters = !(delivery.amount.state === "known" && delivery.amount.value === "0.00");
  const sourceOf = { delivery_fee_unknown: offer.deliveryFee, free_delivery_unknown: offer.freeDeliveryFrom, order_fee_unknown: offer.orderFee, minimum_order_value_unknown: offer.minimumOrderValue } as const;
  for (const [code, part] of [["delivery_fee_unknown", delivery], ["free_delivery_unknown", free], ["order_fee_unknown", orderFee], ["minimum_order_value_unknown", minimumOrder]] as const) {
    if (!part.amount || part.amount.state === "known") continue;
    if (code === "free_delivery_unknown" && !deliveryMatters) continue;
    const detail = part.amount.missing.map((m) => MISSING_TEXT[m.split(":")[1]]).filter(Boolean).join(" ");
    out.push(missing(code, describe[code][1], `${describe[code][0]}${detail ? ` ${detail}` : ""}`, offer.id, why(sourceOf[code])));
  }
  return { delivery, freeFrom: free, orderFee, minimumOrder, missing: out };
}

// --- scenarios ---------------------------------------------------------------------

type Mode = "verified" | "optimistic";
interface Context { input: EngineInput; lines: RequestLine[]; options: Map<string, LineOption[]>; offers: Map<string, SupplierOffer>; terms: Map<string, OfferTerms> }

function problemFor(ctx: Context, mode: Mode, allow: (o: LineOption) => boolean, lineIds = ctx.lines.map((l) => l.id), maxSuppliers: number | null = null) {
  const byId = new Map<string, LineOption>();
  const usable = (o: LineOption) => (mode === "verified" ? o.total.state === "known" : o.total.state === "known" || o.lowerBound !== null);
  const solverOffers: SolverOffer[] = [];
  const offerOk = new Set<string>();
  for (const [id, t] of ctx.terms) {
    const minor = (a: { amount: Amount; lower: string | null }) => (a.amount.state === "known" ? toMinor(a.amount.value) : mode === "optimistic" && a.lower !== null ? toMinor(fixed(a.lower)) : null);
    const delivery = minor(t.delivery), fee = minor(t.orderFee), mov = minor(t.minimumOrder);
    const free = t.freeFrom.amount === null ? null : t.freeFrom.amount.state === "known" ? toMinor(t.freeFrom.amount.value) : mode === "optimistic" ? 0n : undefined;
    const deliveryIsZero = delivery === 0n;
    if (delivery === null || fee === null || mov === null || (free === undefined && !deliveryIsZero)) continue;
    solverOffers.push({ id, deliveryFee: delivery, orderFee: fee, minimumOrder: mov, freeFrom: free ?? null });
    offerOk.add(id);
  }
  const options: SolverOption[][] = lineIds.map((lineId) =>
    (ctx.options.get(lineId) ?? []).filter((o) => allow(o) && usable(o) && offerOk.has(o.offerId)).map((o) => {
      byId.set(o.key, o);
      const cost = o.total.state === "known" ? o.total.value : o.lowerBound!;
      return { id: o.key, offer: o.offerId, supplier: o.supplierId, cost: toMinor(cost) };
    }),
  );
  return { problem: { options, offers: solverOffers, maxSuppliers } satisfies Problem, byId };
}

function allocationOf(a: Assignment, byId: Map<string, LineOption>): Allocation[] {
  return a.choice.map((key) => {
    const o = byId.get(key)!;
    return { requestLineId: o.requestLineId, optionKey: o.key, offerId: o.offerId, supplierId: o.supplierId, quantity: o.quantity, surplus: o.surplus, total: o.total.state === "known" ? o.total.value : o.lowerBound! };
  });
}

function totalsOf(a: Assignment) {
  const goods = Object.values(a.goods).reduce((s, v) => s + v, 0n);
  const fixedTotal = Object.values(a.fixed).reduce((s, v) => s + v, 0n);
  return { goods, fixedTotal };
}

function runScenario(ctx: Context, spec: ScenarioSpec): ScenarioResult {
  const { input } = ctx;
  const allow = (o: LineOption) => !spec.excludeSupplierIds.includes(o.supplierId) && (!spec.onlySupplierIds || spec.onlySupplierIds.includes(o.supplierId));
  const cfg = { timeLimitMs: input.solver.timeLimitMs, nodeLimit: input.solver.nodeLimit, maxAlternatives: input.solver.maxAlternatives };
  // The solver's clock only decides when to stop; a stop is reported, never silently changes a result.
  const verified = problemFor(ctx, "verified", allow, undefined, spec.maxSuppliers);
  const optimistic = problemFor(ctx, "optimistic", allow, undefined, spec.maxSuppliers);
  const v = solve(verified.problem, cfg);
  const o = solve(optimistic.problem, cfg);
  const unboundedOptions = [...ctx.options.values()].flat().filter((x) => allow(x) && x.total.state === "unknown" && x.lowerBound === null).length;

  const describeDeps = (a: Assignment, byId: Map<string, LineOption>): Missing[] => {
    const deps: Missing[] = [];
    for (const key of a.choice) deps.push(...byId.get(key)!.missing.filter((m) => m.impact === "price"));
    for (const offerId of Object.keys(a.goods)) deps.push(...ctx.terms.get(offerId)!.missing);
    return deps;
  };
  // Commercial-term conditions (M2.2) of the offers and offer lines an allocation uses.
  const offerConditions = (a: Assignment, byId: Map<string, LineOption>): Missing[] => {
    const usedLines = new Set(a.choice.map((key) => byId.get(key)!.offerLineId));
    return Object.keys(a.goods).sort().flatMap((id) => (ctx.offers.get(id)!.conditions ?? []).filter((c) => c.impact !== "info" && (!c.offerLineId || usedLines.has(c.offerLineId))));
  };
  const conditionsOf = (a: Assignment, byId: Map<string, LineOption>): Missing[] => [...a.choice.flatMap((key) => byId.get(key)!.missing.filter((m) => m.impact === "feasibility")), ...offerConditions(a, byId)];
  /** Unmodeled discounts of offers this scenario could use but does not: they could make another allocation cheaper. */
  const cheaperUnknowns = (a: Assignment) => {
    const allowed = new Set([...ctx.options.values()].flat().filter(allow).map((x) => x.offerId));
    return [...allowed].filter((id) => !(id in a.goods)).sort().flatMap((id) => (ctx.offers.get(id)!.conditions ?? []).filter((c) => c.mayLower));
  };

  const base = { id: spec.id, label: spec.label, spec, unboundedOptions };
  const solverInfo = (r: SolverResult, byId: Map<string, LineOption>) => ({ status: r.status, nodes: r.nodes, proof: r.proof, alternatives: r.alternatives.map((a) => allocationOf(a, byId)) });
  const optimisticInfo = (cheaperThan: bigint | null) =>
    o.best && (cheaperThan === null || o.best.cost < cheaperThan) ? { total: fromMinor(o.best.cost), allocation: allocationOf(o.best, optimistic.byId), dependsOn: describeDeps(o.best, optimistic.byId) } : null;

  if (v.best && (v.status === "optimal" || v.status === "feasible")) {
    const { goods, fixedTotal } = totalsOf(v.best);
    const delivery = Object.entries(v.best.fixed).reduce((s, [id]) => {
      const t = ctx.terms.get(id)!;
      const free = verified.problem.offers.find((x) => x.id === id)!;
      return s + (free.freeFrom !== null && v.best!.goods[id] >= free.freeFrom ? 0n : toMinor((t.delivery.amount as { value: string }).value));
    }, 0n);
    const conditions = conditionsOf(v.best, verified.byId);
    const lower = cheaperUnknowns(v.best);
    const robust = o.status === "optimal" && !!o.best && o.best.cost >= v.best.cost && unboundedOptions === 0 && !lower.length;
    const proven = v.status === "optimal";
    const reasons = [
      !proven && "výpočet byl zastaven limitem, optimum není prokázáno",
      !robust && o.best && o.best.cost < v.best.cost && `při příznivých neznámých podmínkách může vyjít levněji (dolní mez ${fmt(fromMinor(o.best.cost))} ${input.request.currency})`,
      !robust && unboundedOptions > 0 && `${unboundedOptions} nabídek má cenu, kterou nelze ohraničit (chybí DPH nebo kurz)`,
      !robust && o.status !== "optimal" && "kontrolu neznámých podmínek nebylo možné dokončit",
      lower.length > 0 && `${lower.length} nezapočtených slev jiných nabídek by mohlo vést k levnějšímu nákupu`,
      conditions.length > 0 && `${conditions.length} podmínek není ověřeno (platnost, dodací lhůta, obchodní podmínky)`,
    ].filter(Boolean) as string[];
    return {
      ...base,
      status: proven ? "optimal" : "feasible_not_proven_optimal",
      verification: proven && robust && !conditions.length ? "verified" : "conditional",
      allocation: allocationOf(v.best, verified.byId),
      totals: { goods: fromMinor(goods), delivery: fromMinor(delivery), fees: fromMinor(fixedTotal - delivery), total: fromMinor(v.best.cost) },
      supplierIds: v.best.suppliers, offerIds: Object.keys(v.best.goods).sort(),
      conditions: lower.length ? [...conditions, ...lower] : conditions,
      optimistic: optimisticInfo(v.best.cost),
      solver: solverInfo(v, verified.byId),
      explanation: proven
        ? `Nejnižší náklad mezi nabídkami se známými cenami a podmínkami: ${fmt(fromMinor(v.best.cost))} ${input.request.currency}. ${v.proof}${reasons.length ? ` Omezení: ${reasons.join("; ")}.` : " Žádná neznámá podmínka nemůže vést k levnějšímu nákupu."}`
        : `Nejlepší nalezené řešení ${fmt(fromMinor(v.best.cost))} ${input.request.currency}; ${v.proof}`,
    };
  }
  if (v.status === "timeout") return { ...base, status: "timeout", verification: null, allocation: [], totals: null, supplierIds: [], offerIds: [], conditions: [], optimistic: optimisticInfo(null), solver: solverInfo(v, verified.byId), explanation: v.proof };
  const insufficient = !!o.best || unboundedOptions > 0;
  return {
    ...base,
    status: insufficient ? "insufficient_information" : "infeasible",
    verification: null, allocation: [], totals: null, supplierIds: [], offerIds: [], conditions: [],
    optimistic: optimisticInfo(null),
    solver: solverInfo(v, verified.byId),
    explanation: insufficient
      ? `Žádné řešení nemá všechny ceny a podmínky známé. ${o.best ? `S chybějícími údaji by mohlo stát nejméně ${fmt(fromMinor(o.best.cost))} ${input.request.currency}.` : ""} Doplňte chybějící údaje.`
      : `Požadavek nelze s těmito omezeními splnit. ${v.proof}`,
  };
}

// --- comparison --------------------------------------------------------------------

export function standardScenarios(payload: { maxSuppliers: number | null; preferredSupplierIds: string[] }, extraExcluded: string[] = []): ScenarioSpec[] {
  const scenarios: ScenarioSpec[] = [
    { id: "lowest", label: payload.maxSuppliers ? `Nejnižší ověřený náklad (max. ${payload.maxSuppliers} dodavatelé)` : "Nejnižší ověřený náklad", maxSuppliers: payload.maxSuppliers, onlySupplierIds: null, excludeSupplierIds: [] },
    { id: "single", label: "Jeden dodavatel", maxSuppliers: 1, onlySupplierIds: null, excludeSupplierIds: [] },
  ];
  if (payload.maxSuppliers === null || payload.maxSuppliers > 2) scenarios.push({ id: "max2", label: "Nejvýše dva dodavatelé", maxSuppliers: 2, onlySupplierIds: null, excludeSupplierIds: [] });
  if (payload.preferredSupplierIds.length) scenarios.push({ id: "preferred", label: "Jen preferovaní dodavatelé", maxSuppliers: payload.maxSuppliers, onlySupplierIds: [...payload.preferredSupplierIds].sort(), excludeSupplierIds: [] });
  if (extraExcluded.length) scenarios.push({ id: "excluded", label: "Bez vybraných dodavatelů", maxSuppliers: payload.maxSuppliers, onlySupplierIds: null, excludeSupplierIds: [...extraExcluded].sort() });
  return scenarios;
}

export function compareOffers(input: EngineInput): ComparisonResult {
  const req = input.request;
  const offers = new Map([...input.offers].sort((a, b) => a.id.localeCompare(b.id)).map((o) => [o.id, o]));
  const options = new Map<string, LineOption[]>();
  const lineResults: LineResult[] = [];
  for (const line of req.lines) {
    if (!(compare(line.quantity, "0") > 0)) throw new Error(`Request line ${line.id}: quantity must be positive`);
    const all: LineOption[] = [];
    const excluded: Exclusion[] = [];
    const relevant = input.lines.filter((l) => l.productId === line.productId).sort((a, b) => a.id.localeCompare(b.id));
    for (const offerLine of relevant) {
      const offer = offers.get(offerLine.offerId);
      if (!offer) throw new Error(`Offer ${offerLine.offerId} missing for line ${offerLine.id}`);
      const built = buildOptions(input, line, offerLine, offer);
      all.push(...built.options);
      if (built.exclusion) excluded.push(built.exclusion);
    }
    options.set(line.id, all);
    // Product level: per offer line, its cheapest purchase quantity (unknown totals keep the base quantity).
    const shown = [...new Set(all.map((o) => o.offerLineId))].map((id) => {
      const candidates = all.filter((o) => o.offerLineId === id);
      return candidates.filter((o) => o.total.state === "known").sort((a, b) => compare((a.total as { value: string }).value, (b.total as { value: string }).value) || compare(a.quantity, b.quantity))[0] ?? candidates[0];
    });
    const knownOptions = shown.filter((o) => o.total.state === "known");
    let lowest: LineResult["lowest"];
    if (!knownOptions.length) lowest = { state: "none", reason: shown.length ? "Žádná způsobilá nabídka nemá úplně známou cenu." : "Žádná způsobilá nabídka." };
    else {
      const min = knownOptions.map((o) => (o.total as { value: string }).value).reduce((a, b) => (compare(a, b) <= 0 ? a : b));
      const keys = knownOptions.filter((o) => compare((o.total as { value: string }).value, min) === 0).map((o) => o.key);
      // A cheaper offer could hide behind an unknown price unless its lower bound already exceeds the minimum.
      const hidden = shown.filter((o) => o.total.state === "unknown" && (o.lowerBound === null || compare(o.lowerBound, min) < 0)).length;
      lowest = hidden
        ? { state: "conditional", optionKeys: keys, total: min, reason: `${hidden} ${hidden === 1 ? "nabídka má" : "nabídky mají"} neznámou cenu a mohla by být levnější.` }
        : { state: "verified", optionKeys: keys, total: min };
    }
    const prices = knownOptions.map((o) => (o.unitPrice as { value: string }).value);
    const minPrice = prices.length ? prices.reduce((a, b) => (compare(a, b) <= 0 ? a : b)) : null;
    lineResults.push({
      requestLineId: line.id, productId: line.productId, description: line.description, quantity: line.quantity, unit: line.unit,
      options: shown, excluded, lowest,
      lowestUnitPrice: minPrice === null ? [] : knownOptions.filter((o) => compare((o.unitPrice as { value: string }).value, minPrice) === 0).map((o) => o.key),
    });
  }

  const terms = new Map([...offers.values()].map((o) => [o.id, offerTerms(input, o)]));
  const ctx: Context = { input, lines: req.lines, options, offers, terms };

  // Supplier level: each offer alone, on the lines it covers.
  const cfg = { timeLimitMs: input.solver.timeLimitMs, nodeLimit: input.solver.nodeLimit, maxAlternatives: 0 };
  const supplierResults: SupplierResult[] = [...offers.values()].map((offer) => {
    const only = (o: LineOption) => o.offerId === offer.id;
    const covered = req.lines.filter((l) => (options.get(l.id) ?? []).some(only)).map((l) => l.id);
    const missingLines = req.lines.filter((l) => !covered.includes(l.id)).map((l) => l.id);
    const t = terms.get(offer.id)!;
    const optionMissing = covered.flatMap((id) => (options.get(id) ?? []).filter(only).flatMap((o) => o.missing));
    const coveredOfferLines = new Set(covered.flatMap((id) => (options.get(id) ?? []).filter(only).map((o) => o.offerLineId)));
    const own = (offer.conditions ?? []).filter((c) => !c.offerLineId || coveredOfferLines.has(c.offerLineId));
    const dedup = [...new Map([...t.missing, ...optionMissing, ...own].map((m) => [`${m.code}:${m.offerLineId ?? ""}:${m.requestLineId ?? ""}:${(m.termIds ?? []).join(",")}`, m])).values()];
    const result: SupplierResult = {
      offerId: offer.id, supplierId: offer.supplierId, supplierName: offer.supplierName, filename: offer.filename,
      category: "ineligible", coveredLineIds: covered, missingLineIds: missingLines, allocation: [],
      goods: unknownAmount(), delivery: t.delivery.amount, orderFee: t.orderFee.amount, total: unknownAmount(), knownTotal: null,
      minimumOrderValue: t.minimumOrder.amount, rank: null, missing: dedup,
    };
    if (!covered.length) return result;
    const v = problemFor(ctx, "verified", only, covered);
    const vs = solve(v.problem, cfg);
    const o = problemFor(ctx, "optimistic", only, covered);
    const os = solve(o.problem, cfg);
    const partial = missingLines.length > 0;
    if (vs.best) {
      const { goods, fixedTotal } = totalsOf(vs.best);
      const free = v.problem.offers.find((x) => x.id === offer.id)!;
      const delivery = free.freeFrom !== null && goods >= free.freeFrom ? 0n : free.deliveryFee;
      Object.assign(result, {
        category: partial ? "partial" : "complete", allocation: allocationOf(vs.best, v.byId).map((a) => a.optionKey),
        goods: knownAmount(fromMinor(goods)), delivery: knownAmount(fromMinor(delivery)), orderFee: knownAmount(fromMinor(fixedTotal - delivery)),
        total: knownAmount(fromMinor(vs.best.cost)), knownTotal: fromMinor(vs.best.cost),
      });
    } else if (os.best) {
      result.category = partial ? "partial" : "complete_unknown_terms";
      result.allocation = allocationOf(os.best, o.byId).map((a) => a.optionKey);
      result.knownTotal = fromMinor(os.best.cost);
      result.total = unknownAmount(...new Set(dedup.filter((m) => m.impact !== "info").map((m) => m.code)));
      const goodsKnown = os.best.choice.every((k) => o.byId.get(k)!.total.state === "known");
      if (goodsKnown) result.goods = knownAmount(fromMinor(totalsOf(os.best).goods));
    } else {
      // Even with every unknown at its most favourable value there is no valid order: a known minimum order value is not met.
      const movKnown = t.minimumOrder.amount.state === "known";
      result.category = partial ? "partial" : movKnown ? "below_minimum" : "complete_unknown_terms";
      result.total = unknownAmount(...new Set(dedup.filter((m) => m.impact !== "info").map((m) => m.code)));
    }
    return result;
  });
  const complete = supplierResults.filter((s) => s.category === "complete").sort((a, b) => compare((a.total as { value: string }).value, (b.total as { value: string }).value) || a.offerId.localeCompare(b.offerId));
  complete.forEach((s, i) => (s.rank = i > 0 && compare((s.total as { value: string }).value, (complete[i - 1].total as { value: string }).value) === 0 ? complete[i - 1].rank : i + 1));

  const scenarios = input.scenarios.map((spec) => runScenario(ctx, spec));
  const savings = computeSavings(ctx, scenarios);
  const allMissing = [...new Map([...[...terms.values()].flatMap((t) => t.missing), ...[...options.values()].flat().flatMap((o) => o.missing), ...[...offers.values()].flatMap((o) => o.conditions ?? [])]
    .map((m) => [`${m.code}:${m.offerId}:${m.offerLineId ?? ""}:${m.requestLineId ?? ""}:${(m.termIds ?? []).join(",")}`, m])).values()];
  const main = scenarios.find((s) => s.id === "lowest") ?? scenarios[0] ?? null;
  const warnings: string[] = [];
  if (main?.optimistic && main.status !== "infeasible") warnings.push(`Neznámé podmínky mohou změnit pořadí: s příznivými hodnotami by nákup mohl stát ${fmt(main.optimistic.total)} ${req.currency}.`);
  if (main && main.unboundedOptions > 0) warnings.push(`${main.unboundedOptions} nabídek nelze porovnat, protože chybí sazba DPH nebo kurz.`);
  const conflicts = allMissing.filter((m) => m.reason === "conflicting").length;
  if (conflicts) warnings.push(`${conflicts} ${conflicts === 1 ? "obchodní podmínka si odporuje" : "obchodních podmínek si odporuje"} mezi zdroji; do vyřešení se nepovažují za známé.`);
  const pendingTerms = allMissing.filter((m) => m.reason === "pending_review").length;
  if (pendingTerms) warnings.push(`${pendingTerms} ${pendingTerms === 1 ? "navržená obchodní podmínka čeká" : "navržených obchodních podmínek čeká"} na kontrolu.`);
  const uncovered = lineResults.filter((l) => !l.options.length);
  if (uncovered.length) warnings.push(`${uncovered.length} ${uncovered.length === 1 ? "řádek nemá" : "řádky nemají"} žádnou způsobilou nabídku.`);
  const basis = req.priceBasis === "net" ? "bez DPH" : "s DPH";
  const headline = !main ? "Žádný scénář."
    : main.totals && main.verification === "verified" ? `Nejnižší ověřený náklad ${fmt(main.totals.total)} ${req.currency} ${basis} (${main.supplierIds.length} ${main.supplierIds.length === 1 ? "dodavatel" : "dodavatelé"}).`
    : main.totals ? `Podmíněný výsledek: ${fmt(main.totals.total)} ${req.currency} ${basis}. Nejde o ověřené optimum, viz omezení.`
    : main.status === "insufficient_information" ? "Na ověřené porovnání chybí údaje. Doplňte chybějící obchodní podmínky."
    : main.status === "timeout" ? "Výpočet nedoběhl v časovém limitu."
    : "Požadavek nelze s danými nabídkami a omezeními splnit.";
  return {
    policy: input.policy, asOf: input.asOf, currency: req.currency, priceBasis: req.priceBasis,
    lines: lineResults, suppliers: supplierResults, scenarios, savings, missing: allMissing, assumptions: ASSUMPTIONS,
    summary: { recommendedScenarioId: main?.totals ? main.id : null, status: main?.status ?? null, verification: main?.verification ?? null, headline, warnings },
  };
}

// --- savings -------------------------------------------------------------------------

function computeSavings(ctx: Context, scenarios: ScenarioResult[]): Saving[] {
  const req = ctx.input.request;
  const main = scenarios.find((s) => s.id === "lowest");
  const out: Saving[] = [];
  const saving = (baseline: Saving["baseline"], label: string, baselineTotal: string | null, reason: string | null, baselineConditional: boolean, notes: string[] = []): Saving => {
    const usable = !!main?.totals && baselineTotal !== null;
    const absolute = usable ? sub(baselineTotal!, main!.totals!.total) : null;
    return {
      baseline, label, scenarioId: main?.id ?? "lowest", available: usable, reason: usable ? null : reason ?? (main?.totals ? null : "Hlavní scénář nemá výsledek."),
      baselineTotal, scenarioTotal: main?.totals?.total ?? null, absolute: absolute && fixed(absolute),
      percent: usable && compare(baselineTotal!, "0") > 0 ? fixed(div(mul(absolute!, "100"), baselineTotal!, 2)) : null,
      conditional: main?.verification !== "verified" || baselineConditional,
      notes: [
        ...notes,
        ...(main?.allocation.some((a) => compare(a.surplus, "0") > 0) ? ["Hlavní scénář nakupuje kvůli balení nebo minimálnímu odběru více, než je požadováno."] : []),
        ...(main?.optimistic ? ["Neznámé podmínky by mohly pořadí změnit."] : []),
      ],
    };
  };
  const single = scenarios.find((s) => s.id === "single");
  out.push(single?.totals
    ? saving("single_supplier", "Nejlevnější úplná nabídka jednoho dodavatele", single.totals.total, null, single.verification !== "verified")
    : saving("single_supplier", "Nejlevnější úplná nabídka jednoho dodavatele", null, "Žádný dodavatel nemá úplnou ověřenou nabídku na všechny řádky.", true));

  const runFixed = (allow: (o: LineOption) => boolean) => {
    const p = problemFor(ctx, "verified", allow);
    const r = solve(p.problem, { timeLimitMs: ctx.input.solver.timeLimitMs, nodeLimit: ctx.input.solver.nodeLimit, maxAlternatives: 0 });
    return r.status === "optimal" && r.best ? fromMinor(r.best.cost) : null;
  };
  if (req.baselineSupplierId) {
    const total = runFixed((o) => o.supplierId === req.baselineSupplierId);
    out.push(saving("selected_supplier", "Vybraný dodavatel", total, total ? null : "Vybraný dodavatel nemá úplnou nabídku se známými podmínkami.", false));
  } else out.push(saving("selected_supplier", "Vybraný dodavatel", null, "V požadavku není vybraný srovnávací dodavatel.", false));

  if (req.lines.length && req.lines.every((l) => l.currentSupplierId)) {
    const current = new Map(req.lines.map((l) => [l.id, l.currentSupplierId]));
    const total = runFixed((o) => current.get(o.requestLineId) === o.supplierId);
    out.push(saving("current_allocation", "Současné rozdělení nákupu", total, total ? null : "Současní dodavatelé nemají úplné ověřené nabídky na své řádky.", false));
  } else out.push(saving("current_allocation", "Současné rozdělení nákupu", null, "Současný dodavatel není uveden u všech řádků.", false));

  const h = req.historicalCost;
  if (!h) out.push(saving("historical", "Historický náklad", null, "Historický náklad není zadán.", false));
  else if (h.priceBasis !== req.priceBasis) out.push(saving("historical", "Historický náklad", null, "Historický náklad je v jiném základu DPH než porovnání.", false));
  else {
    const rate = h.currency === req.currency ? "1" : req.exchangeRates.find((r) => r.from === h.currency && r.to === req.currency)?.rate;
    out.push(rate
      ? saving("historical", "Historický náklad", fixed(div(mul(h.amount, rate), "1", 2)), null, false, [`Zdroj: ${h.source} (${h.date}).`])
      : saving("historical", "Historický náklad", null, `Chybí kurz ${h.currency}/${req.currency}.`, false));
  }
  return out;
}
