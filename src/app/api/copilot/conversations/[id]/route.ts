import { handle } from "@/server/http";
import { deleteConversation, getConversation } from "@/server/copilot/conversations";

export const GET = (request: Request, ctx: RouteContext<"/api/copilot/conversations/[id]">) =>
  handle(request, async (session) => Response.json(await getConversation(session, (await ctx.params).id)));

export const DELETE = (request: Request, ctx: RouteContext<"/api/copilot/conversations/[id]">) =>
  handle(request, async (session) => {
    await deleteConversation(session, (await ctx.params).id);
    return new Response(null, { status: 204 });
  }, { access: "read" });
