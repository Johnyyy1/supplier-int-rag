import { Suspense } from "react";
import type { Metadata } from "next";
import { CopilotView } from "@/components/copilot/copilot-view";

export const metadata: Metadata = { title: "Copilot" };

export default function Page() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground md:p-6">Načítám Copilota…</p>}><CopilotView /></Suspense>;
}
