import type { Metadata } from "next";
import { Suspense } from "react";
import { ProjectsView } from "@/components/dashboard/projects-view";
import { repository } from "@/lib/repository";
import Loading from "../loading";

export const metadata: Metadata = { title: "Projekty" };

// searchParams is request data: read it inside Suspense so the route keeps an instant static shell.
async function Projects({ searchParams }: Pick<PageProps<"/projects">, "searchParams">) {
  const { q } = await searchParams;
  return <ProjectsView key={typeof q === "string" ? q : ""} workspaces={await repository.listWorkspaces()} query={typeof q === "string" ? q : ""} />;
}

export default function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  return (
    <Suspense fallback={<Loading />}>
      <Projects searchParams={searchParams} />
    </Suspense>
  );
}
