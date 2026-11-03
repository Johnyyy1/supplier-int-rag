"use client";

import { demoActions, type DraftProject } from "@/lib/demo/store";
import { api, ApiError } from "@/lib/uploads";

/**
 * Creates a persisted project. Where no backend is configured (the public
 * demo), falls back to the browser-only draft the prototype always made.
 */
export async function createProjectOrDraft(input: Omit<DraftProject, "id" | "createdAt">): Promise<{ id: string; draft: boolean }> {
  try {
    const project = await api.createProject(input);
    return { id: project.id, draft: false };
  } catch (error) {
    if (!(error instanceof ApiError && error.code === "backend_unavailable")) throw error;
    const id = `draft-${crypto.randomUUID().slice(0, 8)}`;
    demoActions.addDraft({ ...input, id, createdAt: new Date().toISOString() }, []);
    return { id, draft: true };
  }
}
