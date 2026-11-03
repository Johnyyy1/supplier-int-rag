import type { Metadata } from "next";
import { DocumentsView } from "@/components/records/documents-view";
export const metadata: Metadata = { title: "Dokumenty" };
export default function Page() {
  return <DocumentsView />;
}
