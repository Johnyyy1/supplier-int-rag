import type { Metadata } from "next";
import { DocumentsView } from "@/components/records/documents-view";
export const metadata: Metadata = { title: "Detail · Dokumenty" };
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <DocumentsView id={(await params).id} />;
}
