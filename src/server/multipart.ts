import { LIMITS } from "./pipeline/parse/limits.ts";
import { RequestError } from "./records.ts";

/** Bound the stream itself: chunked uploads need the same cap as Content-Length. */
export async function readUploadForm(request: Request, maxBytes = LIMITS.maxBytes + 64 * 1024): Promise<FormData> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes)
    throw new RequestError(413, "Soubor je větší než 25 MB.");
  if (!request.body) throw new RequestError(400, "Vyberte soubor.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new RequestError(413, "Soubor je větší než 25 MB.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  return new Response(bytes, { headers: { "content-type": request.headers.get("content-type") ?? "" } })
    .formData().catch(() => { throw new RequestError(400, "Neplatný upload."); });
}
