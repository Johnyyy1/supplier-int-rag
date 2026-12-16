import { z } from "zod";
import type { TermType } from "../../lib/commercial/terms.ts";
import { fold, identifiers } from "../documents/representation.ts";

export const Question = z.string().min(1).max(2000).refine((value) => !!value.trim() && !value.includes("\0"));
export type QueryCategory = "product" | "supplier" | "procurement" | "commercial" | "document" | "historical" | "synthesis" | "mixed";

const topics: { matches: RegExp; lexemes: string; types: TermType[] }[] = [
  // "Dodací podmínky" / "delivery terms" cover the charge and the timing (M4 Copilot evaluation).
  { matches: /dodaci\w* podmin|delivery (?:terms|conditions)/, lexemes: "doprav:* | (dodaci <-> podmin:*) | delivery", types: ["delivery_fee", "free_delivery_threshold", "lead_time", "delivery_date"] },
  { matches: /doprav|shipping|delivery(?! (?:date|time))|freight|postovn|transport/, lexemes: "doprav:* | shipping | freight | delivery", types: ["delivery_fee", "free_delivery_threshold"] },
  { matches: /minimum|minimal|moq/, lexemes: "minimum | minimal:* | moq", types: ["minimum_order_quantity", "minimum_order_value"] },
  { matches: /balen|multiples|packaging/, lexemes: "balen:* | packaging", types: ["packaging_requirement"] },
  { matches: /manipul|handling|balne/, lexemes: "manipul:* | handling | balne", types: ["handling_fee"] },
  { matches: /order fee|objednavkov.*poplat/, lexemes: "order <-> fee | objednavkov:* <-> poplat:*", types: ["order_fee"] },
  { matches: /slev|discount|rabat/, lexemes: "slev:* | discount:* | rabat:*", types: ["quantity_discount", "volume_discount"] },
  { matches: /dph|\bvat\b/, lexemes: "dph | vat", types: ["vat_treatment"] },
  { matches: /splat|payment|platb|pay the invoice/, lexemes: "splat:* | payment:* | platb:* | (invoice <-> payment)", types: ["payment_terms"] },
  { matches: /skonto|early payment/, lexemes: "skonto | early <-> payment", types: ["early_payment_discount"] },
  { matches: /dodan|dodaci|lead time|delivery (?:date|time)|expedic/, lexemes: "(lead <-> time) | (dodaci <-> lhut:*) | expedic:*", types: ["lead_time", "delivery_date"] },
  { matches: /sklad|stock|availab|dostup/, lexemes: "sklad:* | stock:* | dostup:* | availab:*", types: ["availability", "stock_limitation"] },
  { matches: /platnost|\bvalid|expir/, lexemes: "platnost:* | valid:* | expir:*", types: ["offer_validity"] },
  { matches: /region|uzemi|geograph/, lexemes: "region:* | uzem:* | geograph:*", types: ["geographic_restriction"] },
  { matches: /vyjim|neplati|except|exclu/, lexemes: "vyjim:* | except:* | exclu:*", types: ["product_exclusion"] },
  { matches: /zaruk|zaruc|warrant/, lexemes: "zaruk:* | zaruc:* | warrant:*", types: ["supplier_condition"] },
  { matches: /podmink|condition/, lexemes: "", types: ["supplier_condition"] },
];

const stop = new Set("a an and are can could do does for from how i in is it me of on or please show the to was what when where which who with you across all find compare jak jaka jake jaky jsou kde kdy ktery ktera ktere ma mi na najdi od pod pro se s u v ve z za".split(" "));

export function understandQuery(raw: string) {
  const question = Question.parse(raw);
  const normalized = fold(question);
  const matched = topics.filter((topic) => topic.matches.test(normalized));
  const termTypes = [...new Set(matched.flatMap((topic) => topic.types))];
  const codes = identifiers(question);
  const declaredCode = normalized.match(/\b(?:manufacturer part(?: number)?|part number|product code|supplier code|cislo dilu|kod produktu|ean|gtin|mpn)\s*[:#]?\s*(?=[a-z0-9./-]*\d)([a-z0-9]+(?:[./-][a-z0-9]+)*)\b/)?.[1];
  const exactCode = declaredCode ?? (/^\d{4,14}$/.test(normalized.trim()) ? normalized.trim() : null);
  const historical = /histor|previous (?:offer|version)|older (?:offer|version)|predchozi|starsi nabidk/.test(normalized);
  const calculation = /cheapest|lowest (?:price|cost)|total cost|optimi[sz]|nejlevnejs|celkov.*(?:cen|naklad)|spocit/.test(normalized);
  const synthesis = /\b(?:both|across|multiple|compare|vsechny|napric|porovnej)\b/.test(normalized);
  let category: QueryCategory = "document";
  if (calculation) category = termTypes.length ? "mixed" : "procurement";
  else if (historical) category = "historical";
  else if (exactCode || codes.length) category = termTypes.length ? "mixed" : "product";
  else if (synthesis) category = "synthesis";
  else if (termTypes.length) category = "commercial";
  else if (/\b(?:supplier (?:lookup|profile)|who (?:is|supplies)|kdo (?:je|dodava)|kontakt na dodavatele)\b/.test(normalized)) category = "supplier";

  return {
    question, category, termTypes, exactCode,
    identifiers: codes,
    literals: question.match(/[+-]?\d+(?:[.,]\d+)?(?:\s?(?:%|(?:CZK|Kč|EUR|USD|ks|units|pieces)\b))?/giu) ?? [],
    lexicalTokens: [...new Set(normalized.match(/[a-z0-9]+/g) ?? [])].filter((token) => !stop.has(token)).slice(0, 32),
    aliases: matched.map((topic) => topic.lexemes).filter(Boolean),
    steps: category === "procurement" ? ["calculateScenarios"] as const
      : category === "mixed" && calculation ? ["calculateScenarios", "retrieveCommercialEvidence"] as const
      : category === "mixed" ? ["lookupProduct", "retrieveCommercialEvidence"] as const
      : category === "product" ? ["lookupProduct", "searchSupplierDocuments"] as const
      : category === "supplier" ? ["lookupSupplier"] as const
      : category === "commercial" ? ["retrieveCommercialEvidence"] as const
      : category === "historical" ? ["listComparisonHistory", "searchSupplierDocuments"] as const
      : ["searchSupplierDocuments"] as const,
  };
}
