import { FileText } from "lucide-react";
import type { Metadata } from "next";
import { PlaceholderScreen } from "@/components/app/placeholder-screen";

export const metadata: Metadata = { title: "Dokumenty" };

export default function DocumentsPage() {
  return (
    <PlaceholderScreen
      icon={FileText}
      title="Dokumenty"
      description="Všechny nahrané nabídky na jednom místě."
      upcoming={["Stav zpracování napříč projekty", "Verze dokumentů a jejich extrahované položky", "Vyhledávání v obsahu nabídek"]}
      cta={{ href: "/projects/nakup-listopad-2026?tab=documents", label: "Zobrazit dokumenty ukázkového projektu" }}
    />
  );
}
