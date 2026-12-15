import { handle } from "@/server/http";
import { deleteDocument, getDocumentDetail } from "@/server/records";

export const GET = (request: Request, ctx: RouteContext<"/api/documents/[id]">) =>
  handle(request, async ({ workspaceId }) => {
    const detail = await getDocumentDetail(workspaceId, (await ctx.params).id);
    return detail ? Response.json(detail) : Response.json({ error: "Dokument neexistuje." }, { status: 404 });
  });

export const DELETE = (request: Request, ctx: RouteContext<"/api/documents/[id]">) =>
  handle(request, async ({ workspaceId }) => {
    await deleteDocument(workspaceId, (await ctx.params).id);
    return new Response(null, { status: 204 });
  });
