import type { Metadata } from "next";
import { ProjectsView } from "@/components/dashboard/projects-view";
import { repository } from "@/lib/repository";

export const metadata: Metadata = { title: "Projekty" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const { q } = await searchParams;
  return <ProjectsView workspaces={await repository.listWorkspaces()} query={typeof q === "string" ? q : ""} />;
}
