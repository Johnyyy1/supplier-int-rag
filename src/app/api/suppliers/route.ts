import { handle } from "@/server/http";
import { listSuppliers } from "@/server/records";

export const GET = (request: Request) =>
  handle(request, async ({ workspaceId }) => Response.json({ suppliers: await listSuppliers(workspaceId) }));
