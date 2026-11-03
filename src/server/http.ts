import { connection } from "next/server";
import { getSession, type Session } from "./auth.ts";
import { BackendUnavailableError } from "./db/client.ts";
import { RequestError } from "./records.ts";

/**
 * Shared route wrapper: request-time rendering, authentication, a same-origin
 * check on writes, and errors mapped to statuses without leaking internals.
 */
export async function handle(request: Request, fn: (session: Session) => Promise<Response>): Promise<Response> {
  await connection();
  try {
    if (request.method !== "GET") {
      const origin = request.headers.get("origin");
      if (origin && new URL(origin).host !== request.headers.get("host"))
        return Response.json({ error: "Požadavek z jiného webu byl odmítnut." }, { status: 403 });
    }
    if (!process.env.DATABASE_URL) throw new BackendUnavailableError("DATABASE_URL is not set");
    const session = await getSession(request);
    if (!session) return Response.json({ error: "Přihlaste se prosím." }, { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Supplier Intelligence", charset="UTF-8"', "Cache-Control": "no-store" } });
    const response = await fn(session);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    if (error instanceof RequestError)
      return Response.json({ error: error.message, ...("documentId" in error ? { documentId: error.documentId } : {}) }, { status: error.status });
    if (error instanceof BackendUnavailableError || (error as { code?: string }).code === "ECONNREFUSED")
      return Response.json({ error: "Zpracování dokumentů není na tomto serveru nakonfigurováno.", code: "backend_unavailable" }, { status: 503 });
    console.error(JSON.stringify({ event: "api.error", path: new URL(request.url).pathname }));
    return Response.json({ error: "Něco se pokazilo. Zkuste to prosím znovu." }, { status: 500 });
  }
}
