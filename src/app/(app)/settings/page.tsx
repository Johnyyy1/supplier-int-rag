import type { Metadata } from "next";
import { WorkspaceMembers } from "@/components/settings/workspace-members";

export const metadata: Metadata = { title: "Nastavení" };

export default function SettingsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-medium tracking-[-0.015em]">Nastavení prostoru</h1>
      <p className="mt-1 text-sm text-muted-foreground">Kdo má do prostoru přístup a s jakou rolí. Odebraný člen ztratí přístup okamžitě, včetně konverzací a zdrojů.</p>
      <div className="mt-8"><WorkspaceMembers /></div>
    </main>
  );
}
