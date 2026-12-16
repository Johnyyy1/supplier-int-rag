import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Wordmark } from "@/components/logo";

export const metadata: Metadata = { title: "Přihlášení" };

export default function SignInPage() {
  return (
    <main className="auth-surface flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="inline-block rounded-md">
          <Wordmark />
        </Link>
        <h1 className="mt-8 text-2xl leading-tight font-medium tracking-[-0.015em]">Přihlášení</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Přihlaste se účtem, který vám vytvořila pozvánka do pracovního prostoru.</p>
        <Suspense>
          <SignInForm />
        </Suspense>
      </div>
    </main>
  );
}
