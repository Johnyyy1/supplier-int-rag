"use client";

import { CloudOff } from "lucide-react";
import Link from "next/link";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <StateMessage
      role="alert"
      icon={CloudOff}
      title="Stránku se nepodařilo načíst"
      description="Vaše uložené změny zůstaly zachované. Zkuste načtení zopakovat, nebo se vraťte na přehled."
      className="min-h-[60dvh] justify-center"
    >
      <Button onClick={retry}>Načíst znovu</Button>
      <Button variant="outline" asChild>
        <Link href="/dashboard">Přejít na přehled</Link>
      </Button>
    </StateMessage>
  );
}
