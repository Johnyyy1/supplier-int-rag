"use client";

import { ChevronRight, CloudOff, FileUp, GitCompareArrows, ListChecks, RotateCcw } from "lucide-react";
import { NewComparisonButton } from "@/components/app/create-project-dialog";
import Link from "next/link";
import { useMemo } from "react";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { demoActions, useDemoState } from "@/lib/demo/store";
import { buildComparison, type Comparison } from "@/lib/domain/comparison";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { plural } from "@/lib/format";
import { useApi, type RealProject } from "@/lib/uploads";
import { BestMix } from "@/components/workspace/overview-tab";
import { ProjectList, toProjectListItems } from "./project-list";

interface QueueItem {
  label: string;
  href: string;
}

function reviewItems(id: string, comparison: Comparison): QueueItem[] {
  const { counts } = comparison;
  const items: QueueItem[] = [];
  if (counts.pendingMatches > 0) {
    items.push({
      label: `${counts.pendingMatches} ${plural(counts.pendingMatches, { one: "shoda čeká", few: "shody čekají", other: "shod čeká" })} na ověření`,
      href: `/projects/${id}?tab=matching`,
    });
  }
  if (counts.unmatched > 0) {
    items.push({
      label: `${counts.unmatched} ${plural(counts.unmatched, { one: "nespárovaný produkt", few: "nespárované produkty", other: "nespárovaných produktů" })}`,
      href: `/projects/${id}?tab=comparison&status=unmatched`,
    });
  }
  if (counts.missingPrices > 0) {
    items.push({
      label: `${counts.missingPrices} ${plural(counts.missingPrices, { one: "chybějící cena", few: "chybějící ceny", other: "chybějících cen" })}`,
      href: `/projects/${id}?tab=comparison&status=incomplete`,
    });
  }
  const unverifiedTerms = counts.unknownShipping + (counts.expiredOffers > 0 ? 1 : 0);
  if (unverifiedTerms > 0) {
    items.push({
      label: `${unverifiedTerms} ${plural(unverifiedTerms, { one: "neověřená podmínka", few: "neověřené podmínky", other: "neověřených podmínek" })}`,
      href: `/projects/${id}?tab=overview`,
    });
  }
  return items;
}

function GettingStarted() {
  const steps = [
    { icon: FileUp, title: "Nahrajte nabídky", text: "PDF, XLSX nebo CSV a ke každému souboru přiřaďte dodavatele." },
    { icon: ListChecks, title: "Zkontrolujte shody", text: "Jisté shody se spárují samy, nejisté rozhodnete vy." },
    { icon: GitCompareArrows, title: "Porovnejte dodavatele", text: "Ceny na stejnou jednotku a ke každé hodnotě její zdroj." },
  ];
  return (
    <section aria-labelledby="getting-started" className="rounded-xl border bg-card">
      <div className="px-6 pt-10 text-center">
        <h2 id="getting-started" className="text-lg font-medium tracking-[-0.01em]">
          Zatím tu nejsou žádné projekty
        </h2>
        <p className="mx-auto mt-1.5 max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
          Projekt spojuje nabídky jednoho nákupu. Založte první porovnání, nebo si obnovte ukázková data a prohlédněte si hotový příklad.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <NewComparisonButton />
          <Button variant="outline" size="lg" className="px-3" onClick={() => demoActions.setScenario("normal")}>
            <RotateCcw aria-hidden="true" />
            Zobrazit ukázková data
          </Button>
        </div>
      </div>
      <ol className="mt-10 grid border-t md:grid-cols-3 md:divide-x">
        {steps.map((step, index) => (
          <li key={step.title} className="flex gap-3 border-b p-5 last:border-b-0 md:border-b-0">
            <step.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            <div>
              <h3 className="text-sm font-medium">
                <span className="sr-only">{index + 1}. </span>
                {step.title}
              </h3>
              <p className="mt-1 text-table leading-normal text-muted-foreground">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Načítám přehled" className="space-y-6">

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <Skeleton className="h-4 w-40" />
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-10" />
          ))}
        </div>
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-24" />
        </div>
      </div>
    </div>
  );
}

export function DashboardView({ workspaces }: { workspaces: ProjectWorkspace[] }) {
  const { decisions, drafts, scenario } = useDemoState();

  const comparisons = useMemo(
    () => workspaces.map((workspace) => ({ workspace, comparison: buildComparison(workspace, decisions) })),
    [workspaces, decisions],
  );

  const active = comparisons.filter(({ workspace }) => workspace.project.status !== "completed");
  const toReview = active.reduce((sum, { comparison }) => sum + comparison.counts.rowsToReview, 0);
  const activeItems = active.reduce((sum, { comparison }) => sum + comparison.rows.length, 0);

  const real = useApi<{ projects: RealProject[] }>("/api/projects");
  const projects = toProjectListItems(workspaces, drafts, real.data?.projects);

  const queue = active
    .map(({ workspace, comparison }) => ({
      id: workspace.project.id,
      name: workspace.project.name,
      items: reviewItems(workspace.project.id, comparison),
    }))
    .filter((entry) => entry.items.length > 0);

  return (
    <div className="max-w-[1280px] space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-medium tracking-[-0.015em]">Přehled</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {scenario === "normal" && toReview > 0
              ? `Otevřete projekt pro kontrolu nabídek nebo sestavení nákupního požadavku.`
              : "Nákupní projekty a nabídky dodavatelů v jednom místě."}
          </p>
        </div>
        <NewComparisonButton />
      </div>

      {scenario === "loading" && <DashboardSkeleton />}
      {scenario === "error" && (
        <div className="rounded-xl border bg-card">
          <StateMessage
            role="alert"
            icon={CloudOff}
            title="Přehled se nepodařilo načíst"
            description="Data projektů teď nejsou dostupná. Rozpracované změny zůstaly uložené. Zkuste načtení zopakovat."
          >
            <Button variant="outline" onClick={() => demoActions.setScenario("normal")}>
              Načíst znovu
            </Button>
          </StateMessage>
        </div>
      )}
      {scenario === "empty" && <GettingStarted />}

      {scenario === "normal" && (
        <>
          <div className="grid items-start gap-5 min-[1380px]:grid-cols-[minmax(0,1fr)_316px]">
            <div className="min-w-0 space-y-5">
            <section aria-labelledby="recent-projects" className="overflow-hidden rounded-xl border bg-card">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <h2 id="recent-projects" className="text-sm font-medium">Poslední projekty</h2>
                <Link href="/projects" className="text-table text-muted-foreground underline-offset-2 transition-colors duration-150 hover:text-foreground hover:underline">
                  Všechny projekty
                </Link>
              </div>
              {real.error && <p role="alert" className="p-3 text-sm text-warning">Vlastní projekty se nepodařilo načíst. <button className="underline" onClick={real.reload}>Zkusit znovu</button></p>}
              {real.loading && <Skeleton className="m-4 h-10" />}
              <ProjectList projects={projects} />
            </section>
            {active.length > 0 && (
              <section aria-labelledby="price-context">
                <h2 id="price-context" className="mb-3 text-sm">Nejnižší ceny po položkách · ukázkové projekty</h2>
                <div className="grid divide-y rounded-xl border bg-card sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                  {active.map(({ workspace, comparison }) => (
                    <div className="min-w-0 p-4" key={workspace.project.id}>
                      <Link className="text-table font-medium text-primary hover:underline" href={`/projects/${workspace.project.id}?tab=overview`}>
                        {workspace.project.name}
                      </Link>
                      <BestMix comparison={comparison} />
                    </div>
                  ))}
                </div>
              </section>
            )}
            </div>
            <section aria-labelledby="review-queue" className="overflow-hidden rounded-xl border bg-card">
              <h2 id="review-queue" className="border-b px-4 py-3 text-sm font-medium">Fronta ke kontrole</h2>
              <div className="bg-primary-subtle px-4 py-3">
                <p className="text-table font-medium text-primary">Ukázkové projekty · zbývá {toReview} z {activeItems}</p>
                <progress aria-label="Položky k prověření" value={toReview} max={activeItems || 1} className="mt-2 block h-1.5 w-full" />
              </div>
              {queue.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">Vše je zkontrolováno. Nic teď nečeká na vaše rozhodnutí.</p>
              ) : (
                <div className="divide-y">
                  {queue.map((entry) => (
                    <div key={entry.id} className="p-2">
                      <h3 className="px-2 pt-1.5 pb-1 text-table leading-snug font-medium">{entry.name}</h3>
                      <ul>
                        {entry.items.map((item) => (
                          <li key={item.href}>
                            <Link
                              href={item.href}
                              className="group flex min-h-8 items-center justify-between gap-3 rounded-md px-2 py-1 text-table text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                            >
                              <span className="tabular">{item.label}</span>
                              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
