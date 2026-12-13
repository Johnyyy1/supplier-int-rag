import { handle } from "@/server/http";
import { enqueueMatching } from "@/server/matching/jobs";
import { decideMatch, getMatching } from "@/server/matching/service";
import { getDb } from "@/server/db/client";
import { getProject, RequestError } from "@/server/records";

export const GET = (request: Request, ctx: RouteContext<"/api/projects/[id]/matching">) =>
  handle(request, async ({ workspaceId }) => Response.json(await getMatching(workspaceId, (await ctx.params).id)));

/** `{ action: "start" }` queues a run; anything else is a decision on one supplier product. */
export const POST = (request: Request, ctx: RouteContext<"/api/projects/[id]/matching">) =>
  handle(request, async ({ workspaceId, userId }) => {
    const id = (await ctx.params).id;
    const body = await request.json().catch(() => null);
    if (body?.action === "start") {
      if (Object.keys(body).length !== 1) throw new RequestError(400, "Neplatný požadavek.");
      if (!(await getProject(workspaceId, id))) throw new RequestError(404, "Projekt neexistuje.");
      await enqueueMatching(getDb(), workspaceId, id);
      return Response.json({ status: "queued" }, { status: 202 });
    }
    return Response.json(await decideMatch(workspaceId, userId, id, body));
  });
