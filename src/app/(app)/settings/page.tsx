import { Settings } from "lucide-react";
import type { Metadata } from "next";
import { PlaceholderScreen } from "@/components/app/placeholder-screen";

export const metadata: Metadata = { title: "Nastavení" };

export default function SettingsPage() {
  return (
    <PlaceholderScreen
      icon={Settings}
      title="Nastavení"
      description="Pracovní prostor, uživatelé a výchozí hodnoty nákupu."
      upcoming={["Účet a přihlášení", "Referenční měna a pravidla porovnání", "Limity pro nahrávané soubory"]}
      cta={{ href: "/dashboard", label: "Zpět na přehled" }}
    />
  );
}
