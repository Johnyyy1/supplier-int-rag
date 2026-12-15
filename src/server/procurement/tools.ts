import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb, type Db } from "../db/client.ts";
import { readSnapshot } from "../matching/service.ts";
import { compareOffers } from "../../lib/procurement/engine.ts";
import { RequestError } from "../records.ts";
import { getComparison, readComparison } from "./comparisons.ts";
import { getRequest } from "./requests.ts";

/**
 * Read-only business tools for a future Copilot. The model chooses a tool and
 * its arguments; every number comes from the deterministic engine or a stored
 * comparison, never from the model. The workspace is always the caller's
 * session, never a tool argument. Nothing here writes or calls an AI provider.
 */

const id = z.uuid();
const ScenarioInput = z.object({
  id: z.string().min(1).max(40), label: z.string().min(1).max(120),
  maxSuppliers: z.number().int().min(1).max(20).nullable(), onlySupplierIds: z.array(id).max(100).nullable(), excludeSupplierIds: z.array(id).max(100),
}).strict();

const decimal = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/).refine((value) => /[1-9]/.test(value));
const ScenarioArgs = z.object({
  comparisonId: id,
  scenarios: z.array(ScenarioInput).min(1).max(5),
  quantityOverrides: z.array(z.object({ requestLineId: z.string().min(1).max(64), quantity: decimal }).strict()).max(200).optional(),
}).strict().refine((args) => !args.quantityOverrides || new Set(args.quantityOverrides.map((line) => line.requestLineId)).size === args.quantityOverrides.length);
const lineRef = z.looseObject({ requestLineId: z.string() });
const resultRef = z.looseObject({ id: z.string(), status: z.string() });

type Reader = Pick<Db, "select" | "execute">;
async function stored(workspaceId: string, comparisonId: string, db: Reader) {
  const found = await readComparison(workspaceId, comparisonId, db);
  if (!found) throw new RequestError(404, "Porovnání neexistuje.");
  return found;
}

export const procurementTools = {
  getProcurementRequest: {
    description: "Načte požadavek na nákup (aktuální verze, řádky, omezení, historie verzí).",
    input: z.object({ requestId: id }).strict(),
    output: z.looseObject({ request: z.looseObject({ id }), current: z.looseObject({ id }).optional(), history: z.array(z.looseObject({ id })) }),
    run: async (workspaceId: string, { requestId }: { requestId: string }, db: Reader) => {
      const r = await getRequest(workspaceId, requestId, db);
      if (!r) throw new RequestError(404, "Požadavek neexistuje.");
      return r;
    },
  },
  getEligibleOffers: {
    description: "Způsobilé a vyloučené nabídky pro řádek požadavku v uloženém porovnání, s důvody vyloučení.",
    input: z.object({ comparisonId: id, requestLineId: z.string().max(64).optional() }).strict(),
    output: z.array(lineRef.extend({ eligible: z.array(z.looseObject({ offerLineId: z.string() })), excluded: z.array(z.object().passthrough()) })),
    run: async (workspaceId: string, a: { comparisonId: string; requestLineId?: string }, db: Reader) =>
      (await stored(workspaceId, a.comparisonId, db)).result.lines.filter((l) => !a.requestLineId || l.requestLineId === a.requestLineId)
        .map((l) => ({ requestLineId: l.requestLineId, description: l.description, lowest: l.lowest, eligible: l.options, excluded: l.excluded })),
  },
  compareSuppliers: {
    description: "Porovnání dodavatelů v uloženém porovnání: pokrytí, celkové náklady, známé a neznámé podmínky.",
    input: z.object({ comparisonId: id }).strict(),
    output: z.array(z.looseObject({ supplierId: id })),
    run: async (workspaceId: string, a: { comparisonId: string }, db: Reader) => (await stored(workspaceId, a.comparisonId, db)).result.suppliers,
  },
  calculateScenarios: {
    description: "Spočítá vlastní scénáře (max. dodavatelů, jen vybraní, vyloučení) deterministickým řešičem nad vstupem uloženého porovnání. Nic neukládá.",
    input: ScenarioArgs,
    output: z.array(resultRef),
    run: async (workspaceId: string, a: z.infer<typeof ScenarioArgs>, db: Reader) => {
      const comparison = await stored(workspaceId, a.comparisonId, db);
      const quantities = new Map(a.quantityOverrides?.map((line) => [line.requestLineId, line.quantity]));
      const request = comparison.input.request;
      if ([...quantities.keys()].some((lineId) => !request.lines.some((line) => line.id === lineId)))
        throw new RequestError(400, "Řádek neexistuje.");
      const lines = request.lines.map((line) => ({ ...line, quantity: quantities.get(line.id) ?? line.quantity }));
      return compareOffers({ ...comparison.input, request: { ...request, lines }, scenarios: a.scenarios }).scenarios;
    },
  },
  getSourceEvidence: {
    description: "Zdroje (buňka dokumentu, kontrola, rozhodnutí o shodě, zadané podmínky) pro čísla jednoho řádku.",
    input: z.object({ comparisonId: id, requestLineId: z.string().max(64), offerLineId: z.string().max(200).optional() }).strict(),
    output: z.array(z.looseObject({ offerLineId: z.string(), supplierId: id })),
    run: async (workspaceId: string, a: { comparisonId: string; requestLineId: string; offerLineId?: string }, db: Reader) => {
      const line = (await stored(workspaceId, a.comparisonId, db)).result.lines.find((l) => l.requestLineId === a.requestLineId);
      if (!line) throw new RequestError(404, "Řádek neexistuje.");
      return line.options.filter((o) => !a.offerLineId || o.offerLineId === a.offerLineId).map((o) => ({ offerLineId: o.offerLineId, supplierId: o.supplierId, steps: o.steps, evidence: o.evidence }));
    },
  },
  explainMissingInformation: {
    description: "Co chybí k ověřenému výsledku a zda to může změnit pořadí.",
    input: z.object({ comparisonId: id }).strict(),
    output: z.looseObject({ summary: z.looseObject({ status: z.string() }), missing: z.array(z.object().passthrough()),
      freshness: z.object({ requestChanged: z.boolean(), dataChanged: z.boolean(), dateChanged: z.boolean() }) }),
    run: async (workspaceId: string, a: { comparisonId: string }, db: Reader) => {
      const result = await getComparison(workspaceId, a.comparisonId, db);
      if (!result) throw new RequestError(404, "Porovnání neexistuje.");
      const { comparison, freshness } = result;
      return { summary: comparison.result.summary, missing: comparison.result.missing, freshness };
    },
  },
} as const;

export type ProcurementToolName = keyof typeof procurementTools;

/** Single entry point: validates model-provided arguments before anything runs. */
export async function runProcurementTool(workspaceId: string, name: string, args: unknown): Promise<unknown> {
  if (!Object.hasOwn(procurementTools, name)) throw new RequestError(400, "Neznámý nástroj.");
  const tool = procurementTools[name as ProcurementToolName];
  const parsed = tool.input.safeParse(args);
  if (!parsed.success) throw new RequestError(400, "Neplatné argumenty nástroje.");
  return readSnapshot(getDb(), async (db) => {
    await db.execute(sql`set local statement_timeout = '2s'`);
    return tool.output.parse(await (tool.run as (w: string, a: unknown, reader: Reader) => Promise<unknown>)(workspaceId, parsed.data, db));
  });
}
