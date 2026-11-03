import type { ProjectWorkspace, Supplier } from "./domain/types";
import { lightingProject } from "./demo/fixtures/project-lighting.ts";
import { materialProject } from "./demo/fixtures/project-material.ts";
import { switchgearProject } from "./demo/fixtures/project-switchgear.ts";
import { suppliers } from "./demo/fixtures/suppliers.ts";

/** Data access seam. A backend-backed implementation replaces `demoRepository`; callers stay the same. */
export interface ProcurementRepository {
  listWorkspaces(): Promise<ProjectWorkspace[]>;
  getWorkspace(projectId: string): Promise<ProjectWorkspace | null>;
  listSuppliers(): Promise<Supplier[]>;
}

export const demoWorkspaces = [materialProject, switchgearProject, lightingProject];

export const demoRepository: ProcurementRepository = {
  listWorkspaces: async () => demoWorkspaces,
  getWorkspace: async (projectId) => demoWorkspaces.find((item) => item.project.id === projectId) ?? null,
  listSuppliers: async () => Object.values(suppliers),
};

export const repository: ProcurementRepository = demoRepository;
