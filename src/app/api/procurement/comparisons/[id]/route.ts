import { handle } from "@/server/http";
import { getComparison } from "@/server/procurement/comparisons";
import { RequestError } from "@/server/records";

export const GET = (request: Request, ctx: RouteContext<"/api/procurement/comparisons/[id]">) =>
  handle(request, async ({ workspaceId }) => {
    const found = await getComparison(workspaceId, (await ctx.params).id);
    if (!found) throw new RequestError(404, "Porovnání neexistuje.");
    return Response.json(found);
  });
