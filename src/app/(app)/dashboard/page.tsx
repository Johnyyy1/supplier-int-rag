import type { Metadata } from "next";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { repository } from "@/lib/repository";

export const metadata: Metadata = { title: "Přehled" };

export default async function DashboardPage() {
  return <DashboardView workspaces={await repository.listWorkspaces()} />;
}
