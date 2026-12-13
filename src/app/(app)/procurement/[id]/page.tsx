import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RequestWorkspace } from "@/components/procurement/request-workspace";
import { isUuid } from "@/lib/ids";

export const metadata: Metadata = { title: "Nákupní požadavek" };

export default function Page(props: PageProps<"/procurement/[id]">) {
  return <Suspense fallback={<div className="p-4 md:p-6" role="status">Načítám požadavek…</div>}><Content {...props} /></Suspense>;
}

async function Content({ params }: PageProps<"/procurement/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return <RequestWorkspace id={id} />;
}
