import { handle } from "@/server/http";
import { copilotFromEnv, startTurn } from "@/server/copilot/conversations";
import { RequestError } from "@/server/records";
import type { StreamEvent } from "@/lib/copilot/types";

/**
 * Asks a question. Validation, ownership and the per-conversation lock are
 * checked before streaming, so they keep their HTTP status. The response is a
 * server-sent event stream of progress (tool names, timings) and the verified
 * answer; model text is never streamed before verification. Closing the
 * connection cancels the stream and with it the turn.
 */
export const POST = (request: Request, ctx: RouteContext<"/api/copilot/conversations/[id]/messages">) =>
  handle(request, async (session) => {
    let runtime;
    try {
      runtime = copilotFromEnv();
    } catch {
      return Response.json({ error: "Copilot je nakonfigurován chybně. Zkontrolujte AI_COPILOT_*.", code: "copilot_misconfigured" }, { status: 503 });
    }
    if (!runtime) return Response.json({ error: "Copilot není na tomto serveru nakonfigurován.", code: "copilot_not_configured" }, { status: 503 });
    const run = await startTurn(session, (await ctx.params).id, await request.json().catch(() => null), runtime);
    // Not request.signal: Next aborts it once the handler has returned the streamed response.
    // A disconnecting client cancels the stream below instead.
    const abort = new AbortController();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: StreamEvent) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          } catch {
            // The client went away; the turn finishes (or cancels) and is still stored.
          }
        };
        try {
          await run(emit, abort.signal);
        } catch (error) {
          console.error(JSON.stringify({ event: "copilot.turn_error", code: error instanceof RequestError ? error.status : "internal" }));
          emit({ type: "error", code: "turn_failed", message: "Odpověď se nepodařilo dokončit." });
        } finally {
          try { controller.close(); } catch { /* already closed */ }
        }
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" } });
  }, { access: "read", limit: "copilot" });
