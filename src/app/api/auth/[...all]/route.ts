import { connection } from "next/server";
import { authMode } from "@/server/auth";
import { getAuth } from "@/server/identity";

/** Better Auth endpoints (sign-in, sign-out, sessions, invitations, members). Only in session mode. */
async function auth(request: Request) {
  await connection();
  if (authMode() !== "session") return Response.json({ error: "Not available in this authentication mode." }, { status: 404 });
  const response = await getAuth().handler(request);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const GET = auth;
export const POST = auth;
