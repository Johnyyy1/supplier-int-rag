import { connection } from "next/server";

/** Liveness: the process serves requests. No dependencies, no data. */
export async function GET() {
  await connection();
  return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
}
