import { handle } from "@/server/http";
import { createProject, listProjects } from "@/server/records";

export const GET = (request: Request) =>
  handle(request, async ({ workspaceId }) => Response.json({ projects: await listProjects(workspaceId) }));

export const POST = (request: Request) =>
  handle(request, async ({ workspaceId }) => {
    const body = await request.json().catch(() => ({}));
    return Response.json({ project: await createProject(workspaceId, body) }, { status: 201 });
  });
