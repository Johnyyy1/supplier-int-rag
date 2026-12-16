import { Suspense } from "react";
import { headers } from "next/headers";
import { AppShell } from "@/components/app/app-shell";
import { repository } from "@/lib/repository";
import { authMode } from "@/server/auth";
import { getAuth } from "@/server/identity";
import Loading from "./loading";

async function currentAccount() {
  const requestHeaders = await headers();
  if (authMode() !== "session" || !requestHeaders.has("cookie")) return null;
  const api = getAuth().api;
  const session = await api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const organizations = await api.listOrganizations({ headers: requestHeaders });
  const spaces = organizations.map(({ id, name }) => ({ id, name }));
  const activeId = "activeOrganizationId" in session.session ? session.session.activeOrganizationId : null;
  const workspace = spaces.find(space => space.id === activeId);
  return { name: session.user.name, spaces, workspace };
}

async function Workspace({ children }: { children: React.ReactNode }) {
  const [workspaces, account] = await Promise.all([repository.listWorkspaces(), currentAccount()]);
  const projectNames = Object.fromEntries(workspaces.map(({ project }) => [project.id, project.name]));
  return <AppShell projectNames={projectNames} account={account}>{children}</AppShell>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<Loading />}><Workspace>{children}</Workspace></Suspense>;
}
