import { handle } from "@/server/http";
import { procurementCatalog } from "@/server/procurement/catalog";
import { createRequest } from "@/server/procurement/requests";
import { RequestError } from "@/server/records";

/** Products, suppliers, offer terms and requests of one project, for the request builder. */
export const GET = (request: Request, ctx: RouteContext<"/api/projects/[id]/procurement">) =>
  handle(request, async ({ workspaceId }) => {
    const catalog = await procurementCatalog(workspaceId, (await ctx.params).id);
    if (!catalog) throw new RequestError(404, "Projekt neexistuje.");
    return Response.json(catalog);
  });

export const POST = (request: Request, ctx: RouteContext<"/api/projects/[id]/procurement">) =>
  handle(request, async ({ workspaceId, userId }) => {
    const body = await request.json().catch(() => null);
    return Response.json(await createRequest(workspaceId, userId, { ...body, projectId: (await ctx.params).id }), { status: 201 });
  });
