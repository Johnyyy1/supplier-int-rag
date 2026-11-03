"use client";

import { Download, Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { useRecords } from "@/components/records/use-records";
import { AddOffersDialog } from "@/components/app/add-offers-dialog";
import { ProjectStatusLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { demoActions, useDemoState } from "@/lib/demo/store";
import { buildComparison, type ComparisonRow, type RowStatus } from "@/lib/domain/comparison";
import { comparisonToCsv } from "@/lib/domain/export";
import { buildInsights } from "@/lib/domain/insights";
import type { ProjectWorkspace, ReviewOutcome } from "@/lib/domain/types";
import { formatDate, plural, PRODUCTS, SUPPLIERS, countOf } from "@/lib/format";
import { AnalysisTab } from "./analysis-tab";
import { ComparisonTab } from "./comparison-tab";
import { DocumentsTab } from "./documents-tab";
import { EvidencePanel } from "./evidence-panel";
import { MatchingTab } from "./matching-tab";
import { OverviewTab } from "./overview-tab";

export type WorkspaceTab = "overview" | "comparison" | "matching" | "documents" | "analysis";

export interface EvidenceSelection {
  requirementId: string;
  lineId: string | null;
}

const OUTCOME_MESSAGE: Record<ReviewOutcome, string> = {
  confirmed: "Shoda potvrzena",
  rejected: "Shoda zamítnuta",
  alternative: "Označeno jako alternativa",
};

export function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function ProjectWorkspaceView({
  workspace: originalWorkspace,
  initialTab,
  initialStatus,
}: {
  workspace: ProjectWorkspace;
  initialTab: WorkspaceTab;
  initialStatus: RowStatus | null;
}) {
  const records = useRecords();
  const workspace = useMemo(() => ({ ...originalWorkspace, suppliers: originalWorkspace.suppliers.map(s => records.suppliers.find(current => current.id === s.id) ?? s) }), [originalWorkspace, records.suppliers]);
  const { project, suppliers, requirements } = workspace;
  const { decisions, uploads } = useDemoState();
  const [tab, setTab] = useState(initialTab);
  const [selection, setSelection] = useState<EvidenceSelection | null>(null);
  const [addOffersOpen, setAddOffersOpen] = useState(false);

  const comparison = useMemo(() => buildComparison(workspace, decisions), [workspace, decisions]);
  const insights = useMemo(() => buildInsights(comparison), [comparison]);
  const projectUploads = uploads.filter((upload) => upload.projectId === project.id).map(upload => ({ ...upload, supplierName: records.suppliers.find(s => s.id === records.documents.find(d => d.id === upload.id)?.supplierId)?.name ?? upload.supplierName }));

  const changeTab = useCallback((next: string) => {
    setTab(next as WorkspaceTab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    url.searchParams.delete("status");
    window.history.replaceState(null, "", url);
  }, []);
  const openMatching = useCallback(() => changeTab("matching"), [changeTab]);

  function decide(lineId: string, outcome: ReviewOutcome) {
    demoActions.decide(lineId, outcome);
    toast(OUTCOME_MESSAGE[outcome], {
      description: "Porovnání bylo přepočítáno.",
      action: { label: "Vrátit", onClick: () => demoActions.undoDecision(lineId) },
    });
  }

  function exportRows(rows: ComparisonRow[], suffix = "") {
    const filename = `porovnani-${project.id}${suffix}-ukazka.csv`;
    downloadCsv(filename, comparisonToCsv(rows, suppliers, project.analysisDate));
    toast("Export připraven", { description: `${filename}, ${countOf(rows.length, { one: "řádek", few: "řádky", other: "řádků" })}` });
  }

  const openEvidence = useCallback(
    (requirementId: string, lineId: string | null = null) => setSelection({ requirementId, lineId }),
    [],
  );

  const TAB_LABEL_CLASS = "h-9 flex-none px-2.5";
  const pending = comparison.counts.pendingMatches;

  return (
    <div className="flex flex-col md:h-full md:min-h-[640px]">
      <header className="shrink-0 bg-card px-4 pt-4 pb-3 md:px-6">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-[1_1_24rem]">
            <h1 className="text-xl leading-tight font-medium tracking-[-0.01em]">{project.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-table text-muted-foreground">
              <ProjectStatusLabel status={project.status} />
              <span className="tabular">{countOf(suppliers.length, SUPPLIERS)}</span>
              <span className="tabular">{countOf(requirements.length, PRODUCTS)}</span>
              <span className="tabular">Aktualizováno {formatDate(project.updatedAt)}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="lg" className="px-3" onClick={() => exportRows(comparison.rows)}>
              <Download aria-hidden="true" />
              Exportovat CSV
            </Button>
            <Button size="lg" className="px-3" onClick={() => setAddOffersOpen(true)}>
              <Plus aria-hidden="true" />
              Přidat nabídky
            </Button>
          </div>
        </div>
      </header>

      <Tabs value={tab} onValueChange={changeTab} className="flex min-h-0 flex-1 flex-col gap-0">
        <div className="shrink-0 overflow-x-auto border-b bg-card px-2 md:px-4">
          <TabsList variant="line" aria-label="Části projektu" className="h-10 gap-1 p-0">
            <TabsTrigger value="overview" className={TAB_LABEL_CLASS}>Přehled</TabsTrigger>
            <TabsTrigger value="comparison" className={TAB_LABEL_CLASS}>Porovnání</TabsTrigger>
            <TabsTrigger value="matching" className={TAB_LABEL_CLASS}>
              Párování produktů
              {pending > 0 && (
                <span
                  aria-label={`${pending} ${plural(pending, { one: "čeká", few: "čekají", other: "čeká" })} na kontrolu`}
                  className="tabular ms-0.5 rounded-full bg-warning-subtle px-1.5 text-xs font-medium text-warning"
                >
                  {pending}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="documents" className={TAB_LABEL_CLASS}>Dokumenty</TabsTrigger>
            <TabsTrigger value="analysis" className={TAB_LABEL_CLASS}>AI analýza</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview" className="min-h-0 flex-1 overflow-y-auto">
          <OverviewTab workspace={workspace} comparison={comparison} onOpenTab={changeTab} />
        </TabsContent>
        <TabsContent value="comparison" className="flex min-h-0 flex-1 flex-col">
          <ComparisonTab
            workspace={workspace}
            insights={insights}
            initialStatus={initialStatus}
            selection={selection}
            decisions={decisions}
            onOpenEvidence={openEvidence}
            onOpenMatching={openMatching}
            onExportSelection={(rows) => exportRows(rows, "-vyber")}
          />
        </TabsContent>
        <TabsContent value="matching" className="min-h-0 flex-1 overflow-y-auto">
          <MatchingTab comparison={comparison} onDecide={decide} onOpenEvidence={openEvidence} />
        </TabsContent>
        <TabsContent value="documents" className="min-h-0 flex-1 overflow-y-auto">
          <DocumentsTab workspace={workspace} uploads={projectUploads} onAdd={() => setAddOffersOpen(true)} />
        </TabsContent>
        <TabsContent value="analysis" className="min-h-0 flex-1 overflow-y-auto">
          <AnalysisTab workspace={workspace} comparison={comparison} insights={insights} onOpenEvidence={openEvidence} />
        </TabsContent>
      </Tabs>

      <EvidencePanel
        workspace={workspace}
        comparison={comparison}
        selection={selection}
        onSelectLine={(lineId) => setSelection((current) => current && { ...current, lineId })}
        onClose={() => setSelection(null)}
        onDecide={decide}
      />
      <AddOffersDialog
        open={addOffersOpen}
        onOpenChange={setAddOffersOpen}
        projectId={project.id}
        supplierOptions={suppliers.map((supplier) => supplier.name)}
      />
    </div>
  );
}
