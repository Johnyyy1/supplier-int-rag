import { handle } from "@/server/http";
import { reviewTerm } from "@/server/commercial/store";

export const POST = (request: Request, ctx: RouteContext<"/api/documents/[id]/terms">) =>
  handle(request, async ({ workspaceId, userId }) => {
    const body = await request.json().catch(() => null);
    return Response.json(await reviewTerm(workspaceId, userId, (await ctx.params).id, body));
  });
