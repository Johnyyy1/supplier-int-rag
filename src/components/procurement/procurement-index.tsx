"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useApi, type RealProject } from "@/lib/uploads";
import { ProcurementSection } from "./procurement-section";

export function ProcurementIndex() {
  const { data, error, reload } = useApi<{ projects: RealProject[] }>("/api/projects");
  const [selected, setSelected] = useState("");
  const project = data?.projects.find(p => p.id === selected) ?? data?.projects[0];

  return (
    <div className="max-w-6xl space-y-6 p-4 md:p-6">
      <header>
        <h1 className="text-2xl">Nákupní požadavky</h1>
        <p className="mt-1 text-sm text-muted-foreground">Vyberte projekt s vlastními nabídkami. V požadavku najdete uložená porovnání i export do Excelu.</p>
      </header>
      {error ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm">{error.message}</p>
          <Button variant="outline" onClick={reload}>Načíst znovu</Button>
        </div>
      ) : !data ? (
        <Skeleton role="status" aria-label="Načítám projekty" className="h-24" />
      ) : !project ? (
        <section className="space-y-3 rounded-xl border bg-card p-6">
          <h2>Začněte nahráním nabídek</h2>
          <p className="text-sm text-muted-foreground">Po kontrole a spárování produktů můžete zadat množství a porovnat dodavatele.</p>
          <Button asChild><Link href="/projects/new">Založit projekt</Link></Button>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-auto space-y-2 sm:max-w-md">
              <Label htmlFor="purchase-project">Projekt</Label>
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
