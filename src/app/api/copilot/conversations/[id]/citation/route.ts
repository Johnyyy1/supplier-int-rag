import { handle } from "@/server/http";
import { previewCitation } from "@/server/copilot/conversations";

export const POST = (request: Request, ctx: RouteContext<"/api/copilot/conversations/[id]/citation">) =>
  handle(request, async (session) => Response.json(await previewCitation(session, (await ctx.params).id, await request.json().catch(() => null))), { access: "read", limit: "retrieval" });
