import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DraftProjectView } from "@/components/workspace/draft-project-view";
import { ProjectWorkspaceView, type WorkspaceTab } from "@/components/workspace/project-workspace";
import type { RowStatus } from "@/lib/domain/comparison";
import { repository } from "@/lib/repository";

const TABS: WorkspaceTab[] = ["overview", "comparison", "matching", "documents", "analysis"];
const STATUSES: RowStatus[] = ["verified", "needs_review", "incomplete", "unmatched"];

export async function generateMetadata({ params }: PageProps<"/projects/[id]">): Promise<Metadata> {
  const workspace = await repository.getWorkspace((await params).id);
  return { title: workspace?.project.name ?? "Projekt" };
}

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { tab, status } = await searchParams;
  const workspace = await repository.getWorkspace(id);

  if (!workspace) {
    // Drafts live in this browser's demo store, so only the client can resolve them.
    if (id.startsWith("draft-")) return <DraftProjectView id={id} />;
    notFound();
  }

  return (
    <ProjectWorkspaceView
      workspace={workspace}
      initialTab={TABS.find((candidate) => candidate === tab) ?? "comparison"}
      initialStatus={STATUSES.find((candidate) => candidate === status) ?? null}
    />
  );
}
