import { z } from "zod";
import { compareOffers } from "../../lib/procurement/engine.ts";
import { RequestError } from "../records.ts";
import { getComparison } from "./comparisons.ts";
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

async function stored(workspaceId: string, comparisonId: string) {
  const found = await getComparison(workspaceId, comparisonId);
  if (!found) throw new RequestError(404, "Porovnání neexistuje.");
  return found;
}

export const procurementTools = {
  getProcurementRequest: {
    description: "Načte požadavek na nákup (aktuální verze, řádky, omezení, historie verzí).",
    input: z.object({ requestId: id }).strict(),
    run: async (workspaceId: string, { requestId }: { requestId: string }) => {
      const r = await getRequest(workspaceId, requestId);
      if (!r) throw new RequestError(404, "Požadavek neexistuje.");
      return r;
    },
  },
  getEligibleOffers: {
    description: "Způsobilé a vyloučené nabídky pro řádek požadavku v uloženém porovnání, s důvody vyloučení.",
    input: z.object({ comparisonId: id, requestLineId: z.string().max(64).optional() }).strict(),
    run: async (workspaceId: string, a: { comparisonId: string; requestLineId?: string }) =>
      (await stored(workspaceId, a.comparisonId)).comparison.result.lines.filter((l) => !a.requestLineId || l.requestLineId === a.requestLineId)
        .map((l) => ({ requestLineId: l.requestLineId, description: l.description, lowest: l.lowest, eligible: l.options, excluded: l.excluded })),
  },
  compareSuppliers: {
    description: "Porovnání dodavatelů v uloženém porovnání: pokrytí, celkové náklady, známé a neznámé podmínky.",
    input: z.object({ comparisonId: id }).strict(),
    run: async (workspaceId: string, a: { comparisonId: string }) => (await stored(workspaceId, a.comparisonId)).comparison.result.suppliers,
  },
  calculateScenarios: {
    description: "Spočítá vlastní scénáře (max. dodavatelů, jen vybraní, vyloučení) deterministickým řešičem nad vstupem uloženého porovnání. Nic neukládá.",
    input: z.object({ comparisonId: id, scenarios: z.array(ScenarioInput).min(1).max(5) }).strict(),
    run: async (workspaceId: string, a: { comparisonId: string; scenarios: z.infer<typeof ScenarioInput>[] }) => {
      const { comparison } = await stored(workspaceId, a.comparisonId);
      return compareOffers({ ...comparison.input, scenarios: a.scenarios }).scenarios;
    },
  },
  getSourceEvidence: {
    description: "Zdroje (buňka dokumentu, kontrola, rozhodnutí o shodě, zadané podmínky) pro čísla jednoho řádku.",
    input: z.object({ comparisonId: id, requestLineId: z.string().max(64), offerLineId: z.string().max(200).optional() }).strict(),
    run: async (workspaceId: string, a: { comparisonId: string; requestLineId: string; offerLineId?: string }) => {
      const line = (await stored(workspaceId, a.comparisonId)).comparison.result.lines.find((l) => l.requestLineId === a.requestLineId);
      if (!line) throw new RequestError(404, "Řádek neexistuje.");
      return line.options.filter((o) => !a.offerLineId || o.offerLineId === a.offerLineId).map((o) => ({ offerLineId: o.offerLineId, supplierId: o.supplierId, steps: o.steps, evidence: o.evidence }));
    },
  },
  explainMissingInformation: {
    description: "Co chybí k ověřenému výsledku a zda to může změnit pořadí.",
    input: z.object({ comparisonId: id }).strict(),
    run: async (workspaceId: string, a: { comparisonId: string }) => {
      const { comparison, freshness } = await stored(workspaceId, a.comparisonId);
      return { summary: comparison.result.summary, missing: comparison.result.missing, freshness };
    },
  },
} as const;

export type ProcurementToolName = keyof typeof procurementTools;

/** Single entry point: validates model-provided arguments before anything runs. */
export async function runProcurementTool(workspaceId: string, name: string, args: unknown) {
  if (!Object.hasOwn(procurementTools, name)) throw new RequestError(400, "Neznámý nástroj.");
  const tool = procurementTools[name as ProcurementToolName];
  const parsed = tool.input.safeParse(args);
  if (!parsed.success) throw new RequestError(400, "Neplatné argumenty nástroje.");
  return (tool.run as (w: string, a: unknown) => Promise<unknown>)(workspaceId, parsed.data);
}
