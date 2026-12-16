import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AcceptInvitation } from "@/components/auth/accept-invitation";
import { Wordmark } from "@/components/logo";

export const metadata: Metadata = { title: "Pozvánka", robots: { index: false } };

// The invitation id is request data; only this part waits for it, the shell prerenders.
async function Invitation({ params }: { params: PageProps<"/invite/[id]">["params"] }) {
  const { id } = await params;
  return <AcceptInvitation invitationId={id} />;
}

export default function InvitePage({ params }: PageProps<"/invite/[id]">) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div aria-hidden="true" className="mesh-app fixed inset-0 -z-10" />
      <div className="w-full max-w-[400px]">
        <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="mx-auto mb-6 block w-fit rounded-md">
          <Wordmark />
        </Link>
        <div className="card materialize p-7 sm:p-8">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">Pozvánka do pracovního prostoru</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Vytvořte si účet pro e-mail, na který pozvánka přišla, nebo se přihlaste existujícím účtem.</p>
          <Suspense><Invitation params={params} /></Suspense>
        </div>
      </div>
    </main>
  );
}
