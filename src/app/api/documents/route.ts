import { handle } from "@/server/http";
import { readUploadForm } from "@/server/multipart";
import { createUpload, listDocuments, RequestError } from "@/server/records";

export const GET = (request: Request) =>
  handle(request, async ({ workspaceId }) => {
    const projectId = new URL(request.url).searchParams.get("projectId") ?? undefined;
    return Response.json({ documents: await listDocuments(workspaceId, { projectId }) });
  });

/** One file per request: multipart `file`, `projectId`, `supplierName`. Returns before processing starts. */
export const POST = (request: Request) =>
  handle(request, async ({ workspaceId }) => {
    const form = await readUploadForm(request);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) throw new RequestError(400, "Vyberte soubor.");
    const document = await createUpload(workspaceId, {
      projectId: String(form.get("projectId") ?? ""),
      supplierName: String(form.get("supplierName") ?? ""),
      filename: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return Response.json({ document }, { status: 201 });
  }, { limit: "upload" });
