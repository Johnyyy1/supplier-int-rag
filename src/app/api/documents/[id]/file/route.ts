import { handle } from "@/server/http";
import { getDocumentFile } from "@/server/records";

/** Authenticated download of the original. Always an attachment, never rendered inline. */
export const GET = (request: Request, ctx: RouteContext<"/api/documents/[id]/file">) =>
  handle(request, async ({ workspaceId }) => {
    const file = await getDocumentFile(workspaceId, (await ctx.params).id);
    if (!file) return Response.json({ error: "Dokument neexistuje." }, { status: 404 });
    const ascii = file.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new Response(Buffer.from(file.bytes), {
      headers: {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  }, { limit: "export" });
