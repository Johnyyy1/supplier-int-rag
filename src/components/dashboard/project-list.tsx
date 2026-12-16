import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { ProjectStatusLabel } from "@/components/status";
import type { DraftProject } from "@/lib/demo/store";
import type { ProjectStatus, ProjectWorkspace } from "@/lib/domain/types";
import type { RealProject } from "@/lib/uploads";
import { formatDate, formatQuantity } from "@/lib/format";

export interface ProjectListItem {
  id: string;
  name: string;
  uploaded?: boolean;
  supplierCount: number;
  productCount: number;
  status: ProjectStatus;
  updatedAt: string;
}

const countLines = (text: string) => text.split("\n").filter((line) => line.trim()).length;

export function toProjectListItems(
  workspaces: ProjectWorkspace[],
  drafts: DraftProject[],
  realProjects: RealProject[] = [],
): ProjectListItem[] {
  return [
    // Projects with real uploads: no comparison yet, so they stay drafts.
    ...realProjects.map((project) => ({
      id: project.id,
      name: project.name,
      uploaded: true,
      supplierCount: project.supplierCount,
      productCount: countLines(project.requestedItems),
      status: "draft" as const,
      updatedAt: project.updatedAt,
    })),
    ...drafts.map((draft) => ({
      id: draft.id,
      name: draft.name,
      supplierCount: 0,
      productCount: countLines(draft.requestedItems),
      status: "draft" as const,
      updatedAt: draft.createdAt,
    })),
    ...workspaces.map(({ project, suppliers, requirements }) => ({
      id: project.id,
      name: project.name,
      supplierCount: suppliers.length,
      productCount: requirements.length,
      status: project.status,
      updatedAt: project.updatedAt,
    })),
  ];
}

/** Table from tablet up, compact linked list on phones. The whole row is one link target. */
export function ProjectList({ projects }: { projects: ProjectListItem[] }) {
  return (
    <>
      <ul className="divide-y md:hidden">
        {projects.map((project) => (
          <li key={project.id}>
            <Link href={`/projects/${project.id}`} className="block p-4 active:bg-muted">
              <span className="block text-sm font-medium">{project.name}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <ProjectStatusLabel status={project.status} />
                <span className="tabular text-table text-muted-foreground">
                  {project.uploaded && "Vlastní data · "}{project.supplierCount} dod. · {project.productCount} prod. · {formatDate(project.updatedAt)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <table className="hidden w-full text-table md:table">
        <thead>
          <tr className="border-b text-start text-muted-foreground">
            <th scope="col" className="px-4 py-2 text-start font-normal">Projekt</th>
            <th scope="col" className="px-3 py-2 text-end font-normal whitespace-nowrap">Dodavatelé</th>
            <th scope="col" className="px-3 py-2 text-end font-normal">Produkty</th>
            <th scope="col" className="px-3 py-2 text-start font-normal">Stav</th>
            <th scope="col" className="px-3 py-2 text-end font-normal">Aktualizováno</th>
            <th scope="col" className="w-20 px-4 py-2"><span className="sr-only">Akce</span></th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {projects.map((project) => (
            <tr key={project.id} className="group relative transition-colors duration-150 hover:bg-muted">
              <td className="min-w-36 wrap-anywhere px-4 py-4 font-medium">
                <Link
                  href={`/projects/${project.id}`}
                  className="outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                >
                  {project.name}
                </Link>
                {project.uploaded && <span className="block text-xs font-normal text-muted-foreground">Vlastní data</span>}
              </td>
              <td className="tabular px-3 py-2.5 text-end">{formatQuantity(project.supplierCount)}</td>
              <td className="tabular px-3 py-2.5 text-end">{formatQuantity(project.productCount)}</td>
              <td className="px-3 py-2.5"><ProjectStatusLabel status={project.status} /></td>
              <td className="tabular px-3 py-2.5 text-end whitespace-nowrap text-muted-foreground">{formatDate(project.updatedAt)}</td>
              <td className="px-4 py-2.5 text-end">
                <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap text-primary" aria-hidden="true">
                  Otevřít
                  <ArrowRight className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none" />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
