import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Přihlášení" };

export default function SignInPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="inline-block rounded-md">
          <Wordmark />
        </Link>
        <h1 className="mt-8 text-2xl leading-tight font-medium tracking-[-0.015em]">Přihlášení zatím není dostupné</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Účty a vlastní pracovní prostory přidáme s napojením na backend. Do té doby si můžete celý postup vyzkoušet v ukázce, bez registrace.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button asChild size="lg" className="px-3">
            <Link href="/dashboard">
              Otevřít demo
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild variant="outline" size="lg" className="px-3">
            <Link href="/">Zpět na úvod</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
