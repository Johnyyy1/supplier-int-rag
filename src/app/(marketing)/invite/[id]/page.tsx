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
    <main className="auth-surface flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="inline-block rounded-md">
          <Wordmark />
        </Link>
        <h1 className="mt-8 text-2xl leading-tight font-medium tracking-[-0.015em]">Pozvánka do pracovního prostoru</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Vytvořte si účet pro e-mail, na který pozvánka přišla, nebo se přihlaste existujícím účtem.</p>
        <Suspense><Invitation params={params} /></Suspense>
      </div>
    </main>
  );
}
