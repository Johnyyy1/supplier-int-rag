import { handle } from "@/server/http";
import { reviewDocument } from "@/server/review";

export const POST = (request: Request, ctx: RouteContext<"/api/documents/[id]/review">) =>
  handle(request, async ({ workspaceId, userId }) => {
    const body = await request.json().catch(() => null);
    return Response.json(await reviewDocument(workspaceId, userId, (await ctx.params).id, body));
  });
