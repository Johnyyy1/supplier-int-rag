import type { Metadata } from "next";
import { SuppliersView } from "@/components/records/suppliers-view";
export const metadata: Metadata = { title: "Detail · Dodavatelé" };
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <SuppliersView id={(await params).id} />;
}
