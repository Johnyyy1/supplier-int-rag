import { Suspense } from "react";
import type { Metadata } from "next";
import { DocumentsView } from "@/components/records/documents-view";
import { RealDocumentView } from "@/components/records/real-document-view";
import { isUuid } from "@/lib/ids";
export const metadata: Metadata = { title: "Detail · Dokumenty" };
export default function Page(props: PageProps<"/documents/[id]">) {
  return <Suspense fallback={<div role="status">Načítám dokument…</div>}><Content {...props} /></Suspense>;
}
async function Content({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Real uploads have UUIDs; demo fixtures and browser-local metadata keep their own ids.
  return isUuid(id) ? <RealDocumentView id={id} /> : <DocumentsView id={id} />;
}
