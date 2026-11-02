import { Building2 } from "lucide-react";
import type { Metadata } from "next";
import { PlaceholderScreen } from "@/components/app/placeholder-screen";

export const metadata: Metadata = { title: "Dodavatelé" };

export default function SuppliersPage() {
  return (
    <PlaceholderScreen
      icon={Building2}
      title="Dodavatelé"
      description="Společný seznam dodavatelů napříč projekty."
      upcoming={["Evidence dodavatelů a jejich kontaktů", "Přehled nabídek a podmínek jednoho dodavatele", "Historie nabídek v čase"]}
      cta={{ href: "/projects/nakup-listopad-2026?tab=overview", label: "Porovnat dodavatele v ukázkovém projektu" }}
    />
  );
}
