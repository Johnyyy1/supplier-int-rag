import { connection } from "next/server";
import { authMode, can, resolveSession, type Access, type Session } from "./auth.ts";
import { BackendUnavailableError, pgCode, runAsTenant } from "./db/client.ts";
import { hit, type LimitName } from "./rate-limit.ts";
import { RequestError } from "./records.ts";

export interface HandleOptions {
  /** Default: read for GET, write otherwise. The Copilot is read-only, so its writes declare "read". */
  access?: Access;
  limit?: LimitName;
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** CSRF defense for cookie sessions, on top of SameSite=Lax cookies: refuse cross-site writes. */
function crossSite(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false; // not a browser cross-site request: browsers send Origin on cross-origin POST/PUT/DELETE
  const expected = process.env.APP_URL ? new URL(process.env.APP_URL).host : request.headers.get("host");
  try {
    return new URL(origin).host !== expected;
  } catch {
    return true;
  }
}

/**
 * Shared route wrapper: request-time rendering, authentication, membership and
 * role check, CSRF check on writes, rate limits, the workspace's database scope
 * (row-level security), and errors mapped to statuses without leaking internals.
 */
export async function handle(request: Request, fn: (session: Session) => Promise<Response>, options: HandleOptions = {}): Promise<Response> {
  await connection();
  try {
    const write = request.method !== "GET" && request.method !== "HEAD";
    if (write && crossSite(request)) return json({ error: "Požadavek z jiného webu byl odmítnut." }, 403);
    if (!process.env.DATABASE_URL) throw new BackendUnavailableError("DATABASE_URL is not set");
    const result = await resolveSession(request);
    if ("error" in result) {
      if (result.error === "no_workspace") return json({ error: "Nemáte přístup k žádnému pracovnímu prostoru.", code: "no_workspace" }, 403);
      return json({ error: "Přihlaste se prosím." }, 401, authMode() === "basic" ? { "WWW-Authenticate": 'Basic realm="Supplier Intelligence", charset="UTF-8"' } : {});
    }
    const { session } = result;
    if (!can(session.role ?? "viewer", options.access ?? (write ? "write" : "read")))
      return json({ error: "Vaše role tuto akci neumožňuje.", code: "forbidden" }, 403);
    if (options.limit) {
      const wait = await hit(options.limit, `${session.workspaceId}:${session.userId}`);
      if (wait !== null) return json({ error: "Příliš mnoho požadavků. Zkuste to prosím za chvíli.", code: "rate_limited" }, 429, { "Retry-After": String(wait) });
    }
    const response = await runAsTenant(session.workspaceId, () => fn(session));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    if (error instanceof RequestError)
      return Response.json({ error: error.message, ...("documentId" in error ? { documentId: error.documentId } : {}), ...("code" in error ? { code: error.code } : {}) }, { status: error.status });
    if (error instanceof BackendUnavailableError || pgCode(error) === "ECONNREFUSED")
      return Response.json({ error: "Zpracování dokumentů není na tomto serveru nakonfigurováno.", code: "backend_unavailable" }, { status: 503 });
    console.error(JSON.stringify({ event: "api.error", path: new URL(request.url).pathname, method: request.method, code: pgCode(error) ?? (error as Error)?.name ?? "unknown" }));
    return Response.json({ error: "Něco se pokazilo. Zkuste to prosím znovu." }, { status: 500 });
  }
}
