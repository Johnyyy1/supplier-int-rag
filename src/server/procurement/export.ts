import ExcelJS from "exceljs";
import type { Amount, ComparisonResult, EngineInput, Provenance } from "../../lib/procurement/terms.ts";
import { trim } from "../pipeline/numbers.ts";

/**
 * XLSX export of one stored comparison. Every number is copied from the stored
 * result, never recomputed here, and written so it reads back to the same
 * decimal. No formulas are written; text that a spreadsheet could read as a
 * formula is neutralized.
 */

const STATUS: Record<string, string> = {
  optimal: "Optimální (prokázáno)", feasible_not_proven_optimal: "Přípustné, optimalita neprokázána", infeasible: "Neproveditelné",
  insufficient_information: "Nedostatek informací", timeout: "Vypršel časový limit",
};
const VERIFICATION: Record<string, string> = { verified: "Ověřeno", conditional: "Podmíněné" };
const CATEGORY: Record<string, string> = { complete: "Úplná nabídka", complete_unknown_terms: "Úplná, neznámé podmínky", partial: "Částečná", below_minimum: "Pod minimální objednávkou", ineligible: "Nezpůsobilá" };

/** OWASP CSV/formula injection: a leading = + - @ tab or CR makes some tools evaluate text. */
export const neutralize = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

/** A decimal string as an exact spreadsheet number; falls back to text if a double cannot hold it. */
export function money(value: string | null | undefined): number | string | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) && String(n) === trim(value) ? n : value;
}
const amount = (a: Amount) => (a.state === "known" ? money(a.value) : "neznámé");

function provenanceText(p: Provenance, filename: (versionId: string) => string) {
  switch (p.kind) {
    case "cell": return [filename(p.documentVersionId), p.locator ?? (p.cellId ? `buňka ${p.cellId}` : null), p.text ? `„${p.text}“` : null].filter(Boolean).join(", ");
    case "review": return `${filename(p.documentVersionId)}, opraveno v kontrole: ${p.field} (${p.actor ?? "?"}, ${p.reviewedAt ?? "?"})`;
    case "request": return `Požadavek, řádek ${p.lineId}`;
    case "match_decision": return `Párování produktu: ${p.status}${p.decisionId ? ` (rozhodnutí ${p.decisionId})` : ""}`;
    case "offer_terms": return `Obchodní podmínky zadané ${p.actor}: ${p.note}`;
  }
}

export interface ExportMeta { comparisonId: string; inputHash: string; createdAt: Date; createdBy: string }

export async function comparisonWorkbook(input: EngineInput, result: ComparisonResult, meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Supplier Intelligence";
  wb.created = meta.createdAt;
  const supplierName = new Map(input.offers.map((o) => [o.supplierId, o.supplierName]));
  const filename = new Map(input.offers.map((o) => [o.id, o.filename]));
  const fileOf = (id: string) => filename.get(id) ?? id;
  const lineName = new Map(input.request.lines.map((l) => [l.id, l.description]));
  const cur = result.currency;
  const basis = result.priceBasis === "net" ? "bez DPH" : "s DPH";

  const sheet = (name: string, columns: [string, number][]) => {
    const ws = wb.addWorksheet(name);
    ws.columns = columns.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    return ws;
  };
  const add = (ws: ExcelJS.Worksheet, values: unknown[]) => {
    const row = ws.addRow(values.map((v) => (typeof v === "string" ? neutralize(v) : v ?? null)));
    row.eachCell((cell) => { if (typeof cell.value === "number") cell.numFmt = "#,##0.00####"; });
    return row;
  };

  // 1. Executive summary
  const summary = sheet("Souhrn", [["Položka", 34], ["Hodnota", 90]]);
  const recommended = result.scenarios.find((s) => s.id === result.summary.recommendedScenarioId);
  for (const [k, v] of [
    ["Požadavek", `${input.request.name} (verze ${input.request.version})`],
    ["Datum porovnání", result.asOf],
    ["Měna a základ", `${cur}, ${basis}`],
    ["Stav", result.summary.status ? STATUS[result.summary.status] : "—"],
    ["Ověření", result.summary.verification ? VERIFICATION[result.summary.verification] : "Neověřeno"],
    ["Shrnutí", result.summary.headline],
    ["Doporučený scénář", recommended?.label ?? "—"],
    [`Celkem (${cur} ${basis})`, recommended?.totals ? money(recommended.totals.total) : "—"],
    ...result.summary.warnings.map((w) => ["Upozornění", w]),
  ] as [string, unknown][]) add(summary, [k, v]);
  add(summary, []);
  add(summary, ["Scénář", "Stav", "Ověření", `Zboží (${cur})`, `Doprava (${cur})`, `Poplatky (${cur})`, `Celkem (${cur})`, "Dodavatelů", "Dolní mez s neznámými", "Vysvětlení"]).font = { bold: true };
  for (const s of result.scenarios)
    add(summary, [s.label, STATUS[s.status], s.verification ? VERIFICATION[s.verification] : "—", money(s.totals?.goods), money(s.totals?.delivery), money(s.totals?.fees), money(s.totals?.total), s.supplierIds.length || null, money(s.optimistic?.total), s.explanation]);
  add(summary, []);
  add(summary, ["Úspora proti", "Dostupné", "Základ", "Scénář", `Úspora (${cur})`, "Úspora (%)", "Podmíněné", "Poznámky"]).font = { bold: true };
  for (const s of result.savings)
    add(summary, [s.label, s.available ? "ano" : `ne: ${s.reason ?? ""}`, money(s.baselineTotal), money(s.scenarioTotal), money(s.absolute), money(s.percent), s.conditional ? "ano" : "ne", s.notes.join(" ")]);

  // 2. Procurement request
  const req = sheet("Požadavek", [["Řádek", 8], ["Produkt (ID)", 38], ["Popis", 40], ["Množství", 12], ["Jednotka", 9], ["Termín", 12], ["Specifikace", 30], ["Současný dodavatel", 24]]);
  for (const l of input.request.lines)
    add(req, [l.id, l.productId, l.description, money(l.quantity), l.unit, l.requiredBy, l.specifications.map((s) => `${s.attribute}=${s.value}`).join("; "), l.currentSupplierId ? supplierName.get(l.currentSupplierId) ?? l.currentSupplierId : null]);
  add(req, []);
  for (const [k, v] of [
    ["Preferovaní dodavatelé", input.request.preferredSupplierIds.map((id) => supplierName.get(id) ?? id).join(", ")],
    ["Vyloučení dodavatelé", input.request.excludedSupplierIds.map((id) => supplierName.get(id) ?? id).join(", ")],
    ["Max. počet dodavatelů", input.request.maxSuppliers ?? "bez omezení"],
    ...input.request.exchangeRates.map((r) => ["Kurz", `1 ${r.from} = ${r.rate} ${r.to} (${r.source}, ${r.asOf})`]),
    ["Historický náklad", input.request.historicalCost ? `${input.request.historicalCost.amount} ${input.request.historicalCost.currency} (${input.request.historicalCost.source}, ${input.request.historicalCost.date})` : "neuveden"],
  ] as [string, unknown][]) add(req, [k, v]);

  // 3. Product-level comparison
  const prod = sheet("Produkty", [["Řádek", 8], ["Produkt", 30], ["Dodavatel", 22], ["Soubor", 22], ["Výsledek", 14], ["Původní cena", 12], ["Cena za", 10], ["Měna", 6], ["DPH", 6], ["Nákup (množství)", 12], ["Balení", 8], ["Přebytek", 10], [`Jedn. cena (${cur} ${basis})`, 14], [`Celkem (${cur} ${basis})`, 14], ["Nejnižší ověřená", 10], ["Důsledky a výpočet", 50], ["Chybí", 40]]);
  for (const line of result.lines) {
    const lowest = line.lowest.state === "none" ? [] : line.lowest.optionKeys;
    for (const o of line.options)
      add(prod, [line.requestLineId, line.description, supplierName.get(o.supplierId), fileOf(o.offerId), "způsobilá", money(o.original.unitPrice), `${trim(o.original.basisQuantity)} ${o.original.basisUnit}`, o.original.currency, o.original.vat, money(o.quantity), money(o.packages), money(o.surplus), amount(o.unitPrice), amount(o.total), lowest.includes(o.key) ? (line.lowest.state === "verified" ? "ano" : "podmíněně") : null, [...o.implications, ...o.steps].join(" | "), o.missing.map((m) => m.message).join(" | ")]);
    for (const e of line.excluded)
      add(prod, [line.requestLineId, line.description, supplierName.get(e.supplierId), fileOf(e.offerId), "vyloučená", null, null, null, null, null, null, null, null, null, null, e.reasons.map((r) => r.message).join(" | "), null]);
  }

  // 4. Supplier-level comparison
  const sup = sheet("Dodavatelé", [["Pořadí", 7], ["Dodavatel", 24], ["Soubor", 24], ["Kategorie", 22], ["Pokryto řádků", 10], ["Chybí řádky", 24], [`Zboží (${cur})`, 14], [`Doprava (${cur})`, 14], [`Poplatek (${cur})`, 14], [`Celkem (${cur})`, 14], [`Známá část (${cur})`, 14], [`Min. objednávka (${cur})`, 14], ["Chybějící údaje", 50]]);
  for (const s of result.suppliers)
    add(sup, [s.rank, s.supplierName, s.filename, CATEGORY[s.category], s.coveredLineIds.length, s.missingLineIds.map((id) => lineName.get(id) ?? id).join(", "), amount(s.goods), amount(s.delivery), amount(s.orderFee), amount(s.total), money(s.knownTotal), amount(s.minimumOrderValue), s.missing.map((m) => m.message).join(" | ")]);

  // 5. Purchasing allocation
  const alloc = sheet("Alokace", [["Scénář", 30], ["Řádek", 8], ["Produkt", 30], ["Dodavatel", 24], ["Soubor", 24], ["Množství", 12], ["Přebytek", 10], [`Celkem (${cur} ${basis})`, 14]]);
  for (const s of result.scenarios) {
    for (const a of s.allocation)
      add(alloc, [s.label, a.requestLineId, lineName.get(a.requestLineId), supplierName.get(a.supplierId), fileOf(a.offerId), money(a.quantity), money(a.surplus), money(a.total)]);
    if (s.totals) for (const [k, v] of [["Zboží", s.totals.goods], ["Doprava", s.totals.delivery], ["Poplatky", s.totals.fees], ["Celkem", s.totals.total]] as const)
      add(alloc, [s.label, null, k, null, null, null, null, money(v)]).font = { bold: k === "Celkem" };
    else add(alloc, [s.label, null, `${STATUS[s.status]}: ${s.explanation}`]);
  }

  // 6. Missing commercial information
  const miss = sheet("Chybějící údaje", [["Dopad", 12], ["Dodavatel", 24], ["Soubor", 24], ["Řádek", 8], ["Kód", 24], ["Popis", 70]]);
  const IMPACT = { price: "cena", feasibility: "proveditelnost", info: "informace" };
  for (const m of result.missing) {
    const offer = input.offers.find((o) => o.id === m.offerId);
    add(miss, [IMPACT[m.impact], offer?.supplierName, offer?.filename, m.requestLineId, m.code, m.message]);
  }

  // 7. Source references
  const src = sheet("Zdroje", [["Řádek", 8], ["Dodavatel", 24], ["Údaj", 18], ["Hodnota", 18], ["Typ zdroje", 14], ["Zdroj", 90]]);
  for (const line of result.lines) for (const o of line.options) for (const e of o.evidence)
    add(src, [line.requestLineId, supplierName.get(o.supplierId), e.label, e.value, e.provenance.kind, provenanceText(e.provenance, fileOf)]);

  // 8. Calculation assumptions
  const asm = sheet("Předpoklady", [["Položka", 30], ["Hodnota", 100]]);
  for (const a of result.assumptions) add(asm, ["Předpoklad", a]);
  for (const [k, v] of [
    ["Výpočetní politika", input.policy], ["Řešič", `${input.solver.version} (limit ${input.solver.timeLimitMs} ms, ${input.solver.nodeLimit} uzlů)`],
    ["ID porovnání", meta.comparisonId], ["Otisk vstupu (SHA-256)", meta.inputHash], ["Vytvořil", meta.createdBy], ["Vytvořeno", meta.createdAt.toISOString()],
    ["Verze požadavku", input.request.versionId],
    ...input.offers.map((o) => ["Nabídka", `${o.supplierName}: ${o.filename} (verze dokumentu ${o.id}, běh ${o.runId}${o.offerTermsId ? `, podmínky ${o.offerTermsId}` : ", podmínky nezadány"})`]),
  ] as [string, unknown][]) add(asm, [k, v]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
