import { handle } from "@/server/http";
import { listComparisons, runComparison } from "@/server/procurement/comparisons";
import { duplicateRequest, getRequest, setArchived, updateRequest } from "@/server/procurement/requests";
import { RequestError } from "@/server/records";

export const GET = (request: Request, ctx: RouteContext<"/api/procurement/requests/[id]">) =>
  handle(request, async ({ workspaceId }) => {
    const id = (await ctx.params).id;
    const snapshot = await getRequest(workspaceId, id);
    if (!snapshot) throw new RequestError(404, "Požadavek neexistuje.");
    return Response.json({ ...snapshot, comparisons: await listComparisons(workspaceId, id) });
  });

/** Saves a new version; `expectedVersion` guards against overwriting someone else's edit. */
export const PUT = (request: Request, ctx: RouteContext<"/api/procurement/requests/[id]">) =>
  handle(request, async ({ workspaceId, userId }) =>
    Response.json(await updateRequest(workspaceId, userId, (await ctx.params).id, await request.json().catch(() => null))));

export const POST = (request: Request, ctx: RouteContext<"/api/procurement/requests/[id]">) =>
  handle(request, async ({ workspaceId, userId }) => {
    const id = (await ctx.params).id;
    const body = await request.json().catch(() => null);
    switch (body?.action) {
      case "compare": return Response.json(await runComparison(workspaceId, userId, id, { expectedVersion: body.expectedVersion }));
      case "duplicate": return Response.json(await duplicateRequest(workspaceId, userId, id), { status: 201 });
      case "archive": await setArchived(workspaceId, id, true); return Response.json({ ok: true });
      case "restore": await setArchived(workspaceId, id, false); return Response.json({ ok: true });
      default: throw new RequestError(400, "Neplatná akce.");
    }
  }, { limit: "procurement" });
