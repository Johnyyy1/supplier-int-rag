import { FileQuestion } from "lucide-react";
import Link from "next/link";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="relative flex min-h-dvh items-center justify-center px-4">
      <div aria-hidden="true" className="mesh-app fixed inset-0 -z-10" />
      <StateMessage icon={FileQuestion} title="Tuto stránku jsme nenašli" description="Odkaz může být neúplný nebo stránka už neexistuje.">
        <Button asChild>
          <Link href="/">Přejít na úvodní stránku</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/dashboard">Otevřít demo</Link>
        </Button>
      </StateMessage>
    </main>
  );
}
