import { handle } from "@/server/http";
import { reprocessDocument } from "@/server/records";

export const POST = (request: Request, ctx: RouteContext<"/api/documents/[id]/reprocess">) =>
  handle(request, async ({ workspaceId }) => {
    await reprocessDocument(workspaceId, (await ctx.params).id);
    return Response.json({ status: "queued" }, { status: 202 });
  }, { limit: "upload" });
