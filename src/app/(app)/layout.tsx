import { AppShell } from "@/components/app/app-shell";
import { repository } from "@/lib/repository";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const workspaces = await repository.listWorkspaces();
  const projectNames = Object.fromEntries(workspaces.map(({ project }) => [project.id, project.name]));
  return <AppShell projectNames={projectNames}>{children}</AppShell>;
}
