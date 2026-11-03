import { handle } from "@/server/http";
import { getProject } from "@/server/records";

export const GET = (request: Request, ctx: RouteContext<"/api/projects/[id]">) =>
  handle(request, async ({ workspaceId }) => {
    const project = await getProject(workspaceId, (await ctx.params).id);
    return project ? Response.json(project) : Response.json({ error: "Projekt neexistuje." }, { status: 404 });
  });
