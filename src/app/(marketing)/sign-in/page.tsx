import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Wordmark } from "@/components/logo";

export const metadata: Metadata = { title: "Přihlášení" };

export default function SignInPage() {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div aria-hidden="true" className="mesh-app fixed inset-0 -z-10" />
      <div className="w-full max-w-[400px]">
        <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="mx-auto mb-6 block w-fit rounded-md">
          <Wordmark />
        </Link>
        <div className="card materialize p-7 sm:p-8">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">Přihlášení</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Přihlaste se účtem, který vám vytvořila pozvánka do pracovního prostoru.</p>
          <Suspense>
            <SignInForm />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
