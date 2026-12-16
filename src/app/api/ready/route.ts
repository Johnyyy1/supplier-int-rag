import { readiness } from "@/server/ops";

/** Readiness: database reachable and the deployment is safely configured. Details need OPS_TOKEN. */
export async function GET(request: Request) {
  const result = await readiness({ authorization: request.headers.get("authorization") });
  return Response.json(result, { status: result.ready ? 200 : 503, headers: { "cache-control": "no-store" } });
}
