import type { SourceLocator } from "./domain/types";

const price = new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
// Fixed time zone keeps server and client output identical during hydration.
const date = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeZone: "Europe/Prague" });
const pluralRules = new Intl.PluralRules("cs-CZ");

export const formatPrice = (value: number) => price.format(value);
export const formatCzk = (value: number) => `${price.format(value)} Kč`;
export const formatWholeCzk = (value: number) => `${whole.format(Math.round(value))} Kč`;
export const formatQuantity = (value: number, unit?: string) =>
  unit ? `${whole.format(value)} ${unit}` : whole.format(value);
export const formatPercent = (value: number) => `${percent.format(value)} %`;
export const formatDate = (value: string) => date.format(new Date(value));

/** Czech plural: 1 položka, 2–4 položky, 5+ položek. */
export function plural(count: number, forms: { one: string; few: string; other: string }) {
  const category = pluralRules.select(count);
  return category === "one" ? forms.one : category === "few" ? forms.few : forms.other;
}

export const countOf = (count: number, forms: { one: string; few: string; other: string }) =>
  `${count} ${plural(count, forms)}`;

export const ITEMS = { one: "položka", few: "položky", other: "položek" };
export const SUPPLIERS = { one: "dodavatel", few: "dodavatelé", other: "dodavatelů" };
export const PRODUCTS = { one: "produkt", few: "produkty", other: "produktů" };

export function formatLocator(locator: SourceLocator) {
  switch (locator.kind) {
    case "pdf":
      return `Strana ${locator.page}, řádek ${locator.row}`;
    case "xlsx":
      return `List ${locator.sheet}, buňka ${locator.cell}`;
    case "csv":
      return `Řádek ${locator.row}, sloupec ${locator.column}`;
  }
}
