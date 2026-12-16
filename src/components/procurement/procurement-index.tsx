"use client";

import { Database, FolderPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StateMessage } from "@/components/state-message";
import { useApi, type RealProject } from "@/lib/uploads";
import { ProcurementSection } from "./procurement-section";

export function ProcurementIndex() {
  const { data, error, reload } = useApi<{ projects: RealProject[] }>("/api/projects");
  const [selected, setSelected] = useState("");
  const project = data?.projects.find(p => p.id === selected) ?? data?.projects[0];

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 pt-3 pb-6 md:px-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">Nákupní požadavky</h1>
        <p className="mt-1 max-w-2xl text-sm text-pretty text-muted-foreground">Vyberte projekt s vlastními nabídkami. V požadavku najdete uložená porovnání i export do Excelu.</p>
      </header>
      {error?.status === 503 || error?.status === 401 ? (
        <StateMessage icon={Database} title="Nákup potřebuje databázi" description="Nákupní požadavky, porovnání a export se ukládají na serveru. V ukázce bez databáze si projděte projekty a porovnání nabídek v projektu." className="card min-h-[320px] justify-center">
          <Button asChild variant="outline"><Link href="/projects">Zobrazit projekty</Link></Button>
        </StateMessage>
      ) : error ? (
        <div role="alert" className="card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-sm">{error.message}</p>
          <Button variant="outline" onClick={reload}>Načíst znovu</Button>
        </div>
      ) : !data ? (
        <div role="status" aria-label="Načítám projekty" className="space-y-4"><div className="skeleton h-9 w-full max-w-md rounded-lg" /><div className="skeleton h-40 rounded-2xl" /></div>
      ) : !project ? (
        <StateMessage icon={FolderPlus} title="Začněte nahráním nabídek" description="Po kontrole a spárování produktů můžete zadat množství a porovnat dodavatele." className="card min-h-[320px] justify-center">
          <Button asChild><Link href="/projects/new">Založit projekt</Link></Button>
        </StateMessage>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-auto space-y-2 sm:max-w-md">
              <Label htmlFor="purchase-project" className="text-xs text-muted-foreground">Projekt</Label>
              <Select value={project.id} onValueChange={setSelected}>
                <SelectTrigger id="purchase-project" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{data.projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button asChild variant="outline"><Link href={`/projects/${project.id}`}>Otevřít projekt</Link></Button>
          </div>
          <ProcurementSection key={project.id} projectId={project.id} />
        </>
      )}
    </div>
  );
}
