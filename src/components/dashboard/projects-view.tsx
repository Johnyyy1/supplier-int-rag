"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { SearchX } from "lucide-react";
import { NewComparisonButton } from "@/components/app/create-project-dialog";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { useDemoState } from "@/lib/demo/store";
import { useApi, type RealProject } from "@/lib/uploads";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { ProjectList, toProjectListItems } from "./project-list";

export function ProjectsView({ workspaces, query }: { workspaces: ProjectWorkspace[]; query: string }) {
  const { drafts } = useDemoState();
  const real = useApi<{ projects: RealProject[] }>("/api/projects");
  const projects = toProjectListItems(workspaces, drafts, real.data?.projects);
  const [search, setSearch] = useState(query);
  const needle = search.trim().toLocaleLowerCase("cs");
  const visible = needle ? projects.filter((project) => project.name.toLocaleLowerCase("cs").includes(needle)) : projects;

  return (
    <div className="max-w-[1280px] space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-2xl leading-tight font-medium tracking-[-0.015em]">Projekty</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {needle ? `Výsledky pro „${search}“` : "Každý projekt spojuje nabídky jednoho nákupu."}
          </p>
        </div>
        <NewComparisonButton />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Input type="search" aria-label="Hledat v projektech" placeholder="Hledat podle názvu projektu…" className="max-w-sm" value={search} onChange={(event) => setSearch(event.target.value)} />
        <span role="status" className="tabular shrink-0 text-table text-muted-foreground">{visible.length} z {projects.length}</span>
      </div>
      <section aria-label="Seznam projektů" className="overflow-hidden rounded-xl border bg-card">
        {visible.length > 0 ? (
          <ProjectList projects={visible} />
        ) : (
          <StateMessage
            icon={SearchX}
            title={`Pro „${search}“ jsme nenašli žádný projekt`}
            description="Zkontrolujte překlep, nebo si zobrazte všechny projekty."
          >
            <Button variant="outline" onClick={() => setSearch("")}>
              Zobrazit všechny projekty
            </Button>
          </StateMessage>
        )}
      </section>
    </div>
  );
}
