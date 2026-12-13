import { handle } from "@/server/http";
import { recordOfferTerms } from "@/server/procurement/offer-terms";

/** Reviewer-entered commercial terms for one offer of the project (append-only). */
export const POST = (request: Request, ctx: RouteContext<"/api/projects/[id]/offer-terms">) =>
  handle(request, async ({ workspaceId, userId }) => {
    const row = await recordOfferTerms(workspaceId, userId, (await ctx.params).id, await request.json().catch(() => null));
    return Response.json({ id: row.id }, { status: 201 });
  });
