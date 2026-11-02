import { FolderSearch } from "lucide-react";
import Link from "next/link";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

export default function AppNotFound() {
  return (
    <StateMessage
      icon={FolderSearch}
      title="Tento projekt jsme nenašli"
      description="Mohl být odstraněn, nebo odkaz není úplný. Otevřete ho ze seznamu projektů."
      className="min-h-[60dvh] justify-center"
    >
      <Button asChild>
        <Link href="/projects">Zobrazit projekty</Link>
      </Button>
    </StateMessage>
  );
}
