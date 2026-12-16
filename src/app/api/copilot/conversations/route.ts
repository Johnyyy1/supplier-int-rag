import { handle } from "@/server/http";
import { copilotFromEnv, createConversation, listConversations } from "@/server/copilot/conversations";

/** The user's conversations and whether (and with which model) the Copilot is configured. */
export const GET = (request: Request) =>
  handle(request, async (session) => {
    let copilot: Record<string, unknown> = { configured: false };
    try {
      const runtime = copilotFromEnv();
      if (runtime) copilot = { configured: true, ...runtime.description };
    } catch {
      copilot = { configured: false, misconfigured: true };
    }
    return Response.json({ conversations: await listConversations(session), copilot });
  });

export const POST = (request: Request) =>
  handle(request, async (session) => Response.json(await createConversation(session, await request.json().catch(() => null)), { status: 201 }), { access: "read" });
