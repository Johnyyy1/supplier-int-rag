import { z } from "zod";

/**
 * What the model may return. Every field is a citation: the id of the parsed
 * cell that holds the value, or null. The model never writes values itself,
 * but may cite the wrong cell; deterministic code reads and parses the cited
 * cell, and a citation to a cell that does not exist is dropped.
 */
export const SCHEMA_VERSION = "offer-v3";

const Ref = z.string().nullable().describe("Cell id such as r12c3, or null when the document does not state it");

export const ItemProposal = z.object({
  row: z.string().regex(/^r\d+$/).describe("Row id of the product line, e.g. r12"),
  description: Ref,
  manufacturer: Ref,
  mpn: Ref.describe("Manufacturer part number / order code of the manufacturer"),
  supplier_code: Ref.describe("The supplier's own article code"),
  ean: Ref,
  quantity: Ref.describe("Offered or requested quantity"),
  unit: Ref.describe("Unit of the quantity"),
  package_size: Ref.describe("Package content, e.g. '50 ks' in 'bal (50 ks)'"),
  unit_price: Ref.describe("Price per pricing unit, without VAT when both are given"),
  price_unit: Ref.describe("What the unit price refers to, e.g. '100 m', 'ks', 'bal'"),
  total_price: Ref.describe("Line total as stated"),
  vat: Ref.describe("VAT rate or VAT statement for this line"),
  moq: Ref.describe("Minimum order quantity"),
  currency: Ref.describe("Currency of this line's prices, when stated per line"),
  delivery_time: Ref,
});

export const ItemsProposal = z.object({ items: z.array(ItemProposal) });

export const OfferProposal = z.object({
  supplier_name: Ref.describe("Name of the supplier issuing the document"),
  offer_date: Ref,
  valid_until: Ref.describe("Validity end date or period as written"),
  currency: Ref.describe("Cell stating the currency of the prices"),
  prices_vat: Ref.describe("Statement whether prices include or exclude VAT"),
  payment_terms: Ref,
  delivery_terms: Ref.describe("Shipping / delivery cost or conditions"),
});

export type Ref = z.infer<typeof Ref>;
export type ItemProposal = z.infer<typeof ItemProposal>;
export type ItemsProposal = z.infer<typeof ItemsProposal>;
export type OfferProposal = z.infer<typeof OfferProposal>;
