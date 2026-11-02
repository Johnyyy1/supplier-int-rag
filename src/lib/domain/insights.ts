import { countOf, formatPrice, ITEMS, plural } from "../format.ts";
import type { Comparison } from "./comparison";

export interface Insight {
  id: string;
  tone: "warning" | "neutral";
  title: string;
  detail: string;
  /** Rows the observation is based on. Empty insights are never produced. */
  requirementIds: string[];
}

/**
 * Rule-derived observations over the demo comparison. These are deliberately
 * not LLM output, and the UI labels them that way. Counts stay current as
 * reviews change.
 */
export function buildInsights(comparison: Comparison): Insight[] {
  const { rows, suppliers, counts } = comparison;
  const insights: Insight[] = [];

  const cheapButUnknown = [...suppliers]
    .filter((summary) => summary.shipping?.status === "unknown" && summary.bestCount > 0)
    .sort((a, b) => b.bestCount - a.bestCount)[0];
  if (cheapButUnknown) {
    insights.push({
      id: "unknown-shipping",
      tone: "warning",
      title: `${cheapButUnknown.supplier.shortName}: nejnižší cena, doprava neznámá`,
      detail: `Vychází nejlevněji u ${cheapButUnknown.bestCount} z ${rows.length} položek, ale nabídka neuvádí dopravu. Celkovou výhodnost proto nelze potvrdit.`,
      requirementIds: rows
        .filter((row) => row.best?.supplier.id === cheapButUnknown.supplier.id)
        .map((row) => row.requirement.id),
    });
  }

  const pending = rows.filter((row) => row.offers.some((offer) => offer.state === "pending_match"));
  if (pending.length > 0) {
    const cheaper = pending.find((row) => row.cheaperPending);
    insights.push({
      id: "pending-matches",
      tone: "warning",
      title: `${counts.pendingMatches} ${plural(counts.pendingMatches, { one: "shoda čeká", few: "shody čekají", other: "shod čeká" })} na ověření`,
      detail: cheaper?.cheaperPending
        ? `Do nejlepší ceny se nepočítají. Například u „${cheaper.product.canonicalName}“ by ${cheaper.cheaperPending.supplier.shortName} snížil cenu na ${formatPrice(cheaper.cheaperPending.unitPrice as number)} Kč/${cheaper.cheaperPending.unit}.`
        : "Do nejlepší ceny se nepočítají, dokud totožnost produktu nepotvrdíte.",
      requirementIds: pending.map((row) => row.requirement.id),
    });
  }

  const incompatible = rows.filter((row) => row.offers.some((offer) => offer.state === "incompatible_unit"));
  if (incompatible.length > 0) {
    insights.push({
      id: "incompatible-units",
      tone: "neutral",
      title: `${countOf(incompatible.length, ITEMS)} s nesrovnatelnou jednotkou`,
      detail: "Dodavatel uvádí balení nebo hmotnost bez převodu na požadovanou jednotku. Přepočet se neodhaduje.",
      requirementIds: incompatible.map((row) => row.requirement.id),
    });
  }

  const expired = rows.filter((row) => row.offers.some((offer) => offer.state === "expired"));
  if (expired.length > 0) {
    insights.push({
      id: "expired-offers",
      tone: "neutral",
      title: `Prošlá nabídka se týká ${countOf(expired.length, { one: "položky", few: "položek", other: "položek" })}`,
      detail: "Ceny z prošlé nabídky zůstávají viditelné, ale do porovnání nevstupují. Vyžádejte si aktuální ceník.",
      requirementIds: expired.map((row) => row.requirement.id),
    });
  }

  const missing = rows.filter((row) => row.offers.some((offer) => offer.state === "missing_price"));
  if (missing.length > 0) {
    insights.push({
      id: "missing-prices",
      tone: "neutral",
      title: `${countOf(missing.length, ITEMS)} bez uvedené ceny`,
      detail: "Chybějící cena se nepočítá jako nula. Tyto položky u daného dodavatele zůstávají neúplné.",
      requirementIds: missing.map((row) => row.requirement.id),
    });
  }

  return insights;
}
