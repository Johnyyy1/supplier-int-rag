// Seeds a DISPOSABLE database with the synthetic Copilot project (eval/copilot/seed.ts)
// in the server's workspace and a second, foreign workspace for the isolation
// checks in e2e/copilot.mjs. Refuses any database not marked disposable.
// Usage: DATABASE_URL=postgresql://…/si_e2e node e2e/seed-copilot.ts
import { assertDisposable } from "../src/server/db/disposable.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
await assertDisposable(url);

const { closeDb } = await import("../src/server/db/client.ts");
const { DEV_WORKSPACE_ID } = await import("../src/server/auth.ts");
const { seedCopilotWorkspace } = await import("../eval/copilot/seed.ts");
const own = await seedCopilotWorkspace(DEV_WORKSPACE_ID, "Rozvaděč RH1 – Copilot (syntetická data)");
const foreign = await seedCopilotWorkspace("00000000-0000-4000-8000-0000000000f2", "Cizí prostor");
console.log(JSON.stringify({ projectId: own.projectId, requestId: own.requestId, comparisonId: own.comparisons.current, documentId: own.documents.elmat.documentId, revisedDocumentId: own.documents.oez.documentId, foreignComparisonId: foreign.comparisons.current }));
await closeDb();
