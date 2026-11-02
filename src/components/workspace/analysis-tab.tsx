import { FileSearch, FlaskConical } from "lucide-react";
import type { Comparison } from "@/lib/domain/comparison";
import type { Insight } from "@/lib/domain/insights";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const SUGGESTED_QUESTIONS = [
  "Které nabídky mají minimální objednací množství?",
  "Proč je některá nabídka označena jako neúplná?",
  "Jaké podmínky má dodavatel Voltana?",
];

export function AnalysisTab({
  workspace,
  comparison,
  insights,
  onOpenEvidence,
}: {
  workspace: ProjectWorkspace;
  comparison: Comparison;
  insights: Insight[];
  onOpenEvidence: (requirementId: string) => void;
}) {
  return (
    <div className="grid max-w-5xl items-start gap-6 p-4 md:p-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <section aria-labelledby="analysis-heading" className="min-w-0 space-y-3">
        <div>
          <h2 id="analysis-heading" className="text-base font-medium">Postřehy k porovnání</h2>
          <p className="mt-2 flex gap-2 rounded-lg bg-muted p-3 text-table leading-normal text-muted-foreground">
            <FlaskConical className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            Ukázka. Postřehy odvozují pevná pravidla z ukázkových dat, nepíše je jazykový model. Ostrá AI analýza bude dostupná až po napojení backendu.
          </p>
        </div>
        {insights.length === 0 ? (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            V tomto projektu teď pravidla nenacházejí nic, co by vyžadovalo pozornost.
          </p>
        ) : (
          <ol className="space-y-3">
            {insights.map((insight) => (
              <li key={insight.id} className="rounded-xl border bg-card p-4">
                <h3 className={cn("text-sm font-medium", insight.tone === "warning" && "text-warning")}>{insight.title}</h3>
                <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{insight.detail}</p>
                <div className="mt-3 border-t pt-2.5">
                  <h4 className="text-xs text-muted-foreground">Podklady</h4>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {insight.requirementIds.slice(0, 6).map((requirementId) => {
                      const row = comparison.rows.find((candidate) => candidate.requirement.id === requirementId);
                      if (!row) return null;
                      return (
                        <li key={requirementId}>
                          <button
                            type="button"
                            onClick={() => onOpenEvidence(requirementId)}
                            className="inline-flex min-h-7 items-center gap-1 rounded-md bg-muted px-2 text-xs transition-colors duration-150 hover:bg-primary-subtle pointer-coarse:min-h-10"
                          >
                            <FileSearch className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                            {row.product.canonicalName}
                          </button>
                        </li>
                      );
                    })}
                    {insight.requirementIds.length > 6 && (
                      <li className="tabular self-center px-1 text-xs text-muted-foreground">
                        a {insight.requirementIds.length - 6} dalších
                      </li>
                    )}
                  </ul>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      <aside className="space-y-6">
        <section aria-labelledby="analysis-data">
          <h2 id="analysis-data" className="text-table font-medium">Použitá data</h2>
          <p className="tabular mt-1 text-table text-muted-foreground">Vyhodnoceno k {formatDate(workspace.project.analysisDate)}</p>
          <ul className="mt-2 space-y-1 text-table">
            {workspace.documents
              .filter((document) => document.processingStatus !== "failed")
              .map((document) => (
                <li key={document.id} className="wrap-anywhere text-muted-foreground">{document.filename}</li>
              ))}
          </ul>
        </section>
        <section aria-labelledby="analysis-questions">
          <h2 id="analysis-questions" className="text-table font-medium">Otázky pro ostrou verzi</h2>
          <p className="mt-1 text-table text-muted-foreground">Dotazování nad dokumenty zatím není dostupné.</p>
          <ul className="mt-2 list-disc space-y-1 ps-4 text-table text-muted-foreground">
            {SUGGESTED_QUESTIONS.map((question) => (
              <li key={question}>{question}</li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
