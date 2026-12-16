import { handle } from "@/server/http";
import { getComparison } from "@/server/procurement/comparisons";
import { comparisonWorkbook } from "@/server/procurement/export";
import { RequestError } from "@/server/records";

/** XLSX of one stored comparison; numbers come from the stored result, never recomputed. */
export const GET = (request: Request, ctx: RouteContext<"/api/procurement/comparisons/[id]/export">) =>
  handle(request, async ({ workspaceId }) => {
    const found = await getComparison(workspaceId, (await ctx.params).id);
    if (!found) throw new RequestError(404, "Porovnání neexistuje.");
    const c = found.comparison;
    const bytes = await comparisonWorkbook(c.input, c.result, { comparisonId: c.id, inputHash: c.inputHash, createdAt: c.createdAt, createdBy: c.createdBy });
    const name = `porovnani-${c.input.request.name}-v${c.input.request.version}-${c.input.asOf}.xlsx`;
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "x-content-type-options": "nosniff",
      },
    });
  }, { limit: "export" });
