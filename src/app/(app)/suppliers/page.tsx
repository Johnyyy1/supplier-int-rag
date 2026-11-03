import type { Metadata } from "next";
import { SuppliersView } from "@/components/records/suppliers-view";
export const metadata: Metadata = { title: "Dodavatelé" };
export default function Page() {
  return <SuppliersView />;
}
