import { handle } from "@/server/http";
import { getDocumentDetail } from "@/server/records";

export const GET = (request: Request, ctx: RouteContext<"/api/documents/[id]">) =>
  handle(request, async ({ workspaceId }) => {
    const detail = await getDocumentDetail(workspaceId, (await ctx.params).id);
    return detail ? Response.json(detail) : Response.json({ error: "Dokument neexistuje." }, { status: 404 });
  });
