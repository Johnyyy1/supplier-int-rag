import type { Metadata } from "next";
import { Appearance } from "@/components/settings/appearance";
import { WorkspaceMembers } from "@/components/settings/workspace-members";

export const metadata: Metadata = { title: "Nastavení" };

export default function SettingsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-4 pt-3 pb-6 md:px-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">Nastavení prostoru</h1>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">Kdo má do prostoru přístup a s jakou rolí. Odebraný člen ztratí přístup okamžitě, včetně konverzací a zdrojů.</p>
      </header>
      <Appearance />
      <WorkspaceMembers />
    </div>
  );
}
