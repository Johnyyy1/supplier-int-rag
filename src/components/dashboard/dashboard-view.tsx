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
import { ITEMS, countOf, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BestMix } from "@/components/workspace/overview-tab";
import { useApi, type RealProject } from "@/lib/uploads";
import { ProjectList, toProjectListItems } from "./project-list";

function Summary({ items }: { items: { label: string; value: number; context: string; meter?: { value: number; max: number; label: string } }[] }) {
  return (
    <dl className="card grid grid-cols-2 overflow-hidden lg:grid-cols-4">
      {items.map((item, index) => (
        <div
          key={item.label}
          className={cn("px-5 py-4", index % 2 === 1 && "border-s", index >= 2 && "border-t lg:border-t-0", index === 2 && "lg:border-s")}
        >
          <dt className="text-table text-muted-foreground">{item.label}</dt>
          <dd className="tabular mt-1.5 text-[28px] leading-none font-semibold tracking-[-0.03em]">{item.value}</dd>
          <dd className="mt-1.5 text-xs text-muted-foreground">{item.context}</dd>
          {item.meter && <dd><progress aria-label={item.meter.label} className="meter mt-2.5 block w-full max-w-40" value={item.meter.value} max={item.meter.max || 1} /></dd>}
        </div>
      ))}
    </dl>
  );
}

/** Concept 3 readiness: how much of each active project is decided, and the lowest priced mix so far. */
function Readiness({ entries }: { entries: { workspace: ProjectWorkspace; comparison: Comparison }[] }) {
  return (
    <section aria-labelledby="readiness" className="card overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-5 py-3.5">
        <h2 id="readiness" className="text-[15px] font-semibold">Připravenost k nákupu</h2>
        <span className="text-xs text-muted-foreground">Ukázkové projekty · bez DPH a bez dopravy</span>
      </div>
      <ul className="grid divide-y md:grid-cols-2 md:divide-y-0">
        {entries.map(({ workspace, comparison }, index) => {
          const total = comparison.rows.length;
          const done = comparison.counts.verified;
          return (
            <li key={workspace.project.id} className={cn("group relative min-w-0 p-5 transition-colors hover:bg-hover/40", index % 2 === 1 && "md:border-s", index >= 2 && "md:border-t")}>
              <div className="flex items-start justify-between gap-3">
                <Link href={`/projects/${workspace.project.id}?tab=overview`} className="min-w-0 text-sm font-medium wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
                  {workspace.project.name}
                </Link>
                <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </div>
              <div className="mt-3 flex items-center gap-3">
                <progress aria-label={`Ověřené položky · ${workspace.project.name}`} className="meter block flex-1" value={done} max={total || 1} />
                <span className="tabular shrink-0 text-xs text-muted-foreground">{done} z {total} ověřeno</span>
              </div>
              <BestMix comparison={comparison} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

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
    <section aria-labelledby="getting-started" className="card">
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
      <Skeleton className="h-[122px] rounded-2xl lg:h-[106px]" />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3 card p-4">
          <Skeleton className="h-4 w-40" />
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-10" />
          ))}
        </div>
        <div className="space-y-3 card p-4">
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
  const supplierIds = new Set(workspaces.flatMap(({ suppliers }) => suppliers.map((supplier) => supplier.id)));
  const offerCount = workspaces.reduce((sum, { offers }) => sum + offers.length, 0);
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
    <div className="mx-auto max-w-[1600px] space-y-6 px-4 pt-3 pb-6 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.025em]">Přehled</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {scenario === "normal" && toReview > 0
              ? `U ${countOf(toReview, { one: "položky", few: "položek", other: "položek" })} v aktivních projektech čeká rozhodnutí nebo chybí údaje.`
              : "Nákupní projekty a nabídky dodavatelů v jednom místě."}
          </p>
        </div>
        <NewComparisonButton />
      </div>

      {scenario === "loading" && <DashboardSkeleton />}
      {scenario === "error" && (
        <div className="card">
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
          <Summary
            items={[
              { label: "Aktivní projekty", value: active.length, context: `z ${workspaces.length} celkem` },
              { label: "Nabídky dodavatelů", value: offerCount, context: `od ${supplierIds.size} dodavatelů` },
              {
                label: "Položky ke kontrole",
                value: toReview,
                context: `z ${countOf(activeItems, ITEMS)} v aktivních`,
                meter: { value: activeItems - toReview, max: activeItems, label: "Ověřené položky v aktivních projektech" },
              },
              {
                label: "Dokončená porovnání",
                value: workspaces.filter(({ project }) => project.status === "completed").length,
                context: "připravena k rozhodnutí",
              },
            ]}
          />
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-5">
              {active.length > 0 && <Readiness entries={active} />}
              <section aria-labelledby="recent-projects" className="card overflow-hidden">
                <div className="flex items-center justify-between border-b px-5 py-3.5">
                  <h2 id="recent-projects" className="text-[15px] font-semibold">Poslední projekty</h2>
                  <Link href="/projects" className="text-table text-muted-foreground underline-offset-2 transition-colors duration-150 hover:text-foreground hover:underline">
                    Všechny projekty
                  </Link>
                </div>
                {real.error && real.error.status !== 503 && real.error.status !== 401 && (
                  <p role="alert" className="flex flex-wrap items-center gap-x-2 border-b bg-warning-subtle/60 px-5 py-2.5 text-sm">
                    Vlastní projekty se nepodařilo načíst.
                    <button type="button" className="font-medium underline underline-offset-2" onClick={real.reload}>Zkusit znovu</button>
                  </p>
                )}
                <ProjectList projects={projects} />
              </section>
            </div>
            <section aria-labelledby="review-queue" className="card overflow-hidden xl:sticky xl:top-[calc(72px+var(--safe-t))]">
              <h2 id="review-queue" className="border-b px-5 py-3.5 text-[15px] font-semibold">Fronta ke kontrole</h2>
              {queue.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted-foreground">Vše je zkontrolováno. Nic teď nečeká na vaše rozhodnutí.</p>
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
                              className="group flex min-h-8 items-center justify-between gap-3 rounded-md px-2 py-1 text-table text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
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
