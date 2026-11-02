"use client";

import {
  columnSizingFeature,
  createSortedRowModel,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronsUpDown,
  CloudOff,
  Copy,
  Download,
  FileSearch,
  FlaskConical,
  GitCompareArrows,
  MoreHorizontal,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import { toast } from "sonner";
import { ROW_STATUS_LABEL, RowStatusLabel } from "@/components/status";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { demoActions, useDemoState } from "@/lib/demo/store";
import { buildComparison, type ComparisonRow, type EvaluatedOffer, type RowStatus } from "@/lib/domain/comparison";
import type { Insight } from "@/lib/domain/insights";
import type { ProjectWorkspace, Review, Supplier } from "@/lib/domain/types";
import { ITEMS, countOf, formatCzk, formatPercent, formatQuantity, formatWholeCzk } from "@/lib/format";
import { cn } from "@/lib/utils";
import { OFFER_STATE, offerCellContent } from "./offer-state";
import type { EvidenceSelection } from "./project-workspace";

interface ComparisonColumnMeta {
  align?: "end";
  /** Inline-start offset in px for sticky columns. */
  sticky?: number;
  /** Removes cell padding so a button can fill the cell. */
  flush?: boolean;
  tint?: boolean;
  label?: string;
}

const features = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  columnSizingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { basic: sortFn_basic },
  columnMeta: {} as ComparisonColumnMeta,
});
type Column = ColumnDef<typeof features, ComparisonRow>;

const STATUSES: RowStatus[] = ["needs_review", "incomplete", "unmatched", "verified"];

const SORT_OPTIONS = [
  { value: "product", label: "Produkt" },
  { value: "best", label: "Nejnižší cena" },
  { value: "spread", label: "Rozdíl cen" },
  { value: "status", label: "Stav" },
];

const STATUS_ORDER: Record<RowStatus, number> = { unmatched: 0, needs_review: 1, incomplete: 2, verified: 3 };

// Selection reaches cells through context: if column definitions depended on it, every
// selection change would create new cell components and remount the table, dropping focus.
const ActiveLineContext = createContext<string | null>(null);

function OfferCell({
  offer,
  isBest,
  onOpen,
}: {
  offer: EvaluatedOffer;
  isBest: boolean;
  onOpen: () => void;
}) {
  const isActive = useContext(ActiveLineContext) === offer.line.id;
  const content = offerCellContent(offer);
  const label = `${offer.supplier.shortName}: ${content.primary}${offer.unitPrice !== null ? ` Kč/${offer.unit}` : ""}, ${isBest ? "nejnižší srovnatelná cena" : OFFER_STATE[offer.state].label}. Zobrazit zdroj`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isActive}
      onClick={onOpen}
      className={cn(
        "flex size-full min-h-11 flex-col items-end justify-center px-2.5 py-1.5 text-end transition-colors duration-150 hover:bg-primary-subtle focus-visible:-outline-offset-2 aria-pressed:bg-primary-subtle",
        isBest && "bg-success-subtle",
      )}
    >
      <span
        className={cn(
          "tabular flex items-center gap-1 whitespace-nowrap",
          isBest && "font-medium text-success",
          content.muted && "text-muted-foreground",
          offer.unitPrice === null && !content.muted && "text-muted-foreground italic",
        )}
      >
        {isBest && <ArrowDown className="size-3" strokeWidth={2.5} aria-hidden="true" />}
        {content.primary}
      </span>
      {content.secondary && (
        <span className={cn("tabular text-xs whitespace-nowrap", content.flag ? "text-warning" : "text-muted-foreground")}>
          {content.secondary}
        </span>
      )}
    </button>
  );
}

function SupplierHeading({ supplier, workspace }: { supplier: Supplier; workspace: ProjectWorkspace }) {
  const offer = workspace.offers.find((candidate) => candidate.supplierId === supplier.id);
  const expired = offer && offer.validUntil < workspace.project.analysisDate;
  const unknownShipping = offer?.shipping.status === "unknown";
  return (
    <span className="flex flex-col items-end">
      <span title={supplier.name}>{supplier.shortName}</span>
      <span
        title={expired ? "Platnost nabídky skončila" : unknownShipping ? "Doprava není v nabídce uvedena" : "Cena bez DPH za požadovanou jednotku"}
        className={cn("text-xs font-normal", expired || unknownShipping ? "text-warning" : "text-muted-foreground")}
      >
        {expired ? "Prošlá" : unknownShipping ? "Doprava ?" : "Kč/jedn."}
        {unknownShipping && !expired && <span className="sr-only"> není uvedena</span>}
      </span>
    </span>
  );
}

function SortIcon({ direction }: { direction: false | "asc" | "desc" }) {
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ChevronsUpDown;
  return <Icon className={cn("size-3 shrink-0", !direction && "opacity-50")} aria-hidden="true" />;
}

function FilterMenu({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="lg" className={cn("gap-1.5 px-2.5", count > 0 && "border-input")}>
          {label}
          {count > 0 && (
            <span className="tabular rounded bg-primary-subtle px-1 text-xs font-medium text-primary">
              <span className="sr-only">vybráno </span>
              {count}
            </span>
          )}
          <ChevronDown className="text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function InsightsStrip({
  insights,
  activeId,
  onFocus,
}: {
  insights: Insight[];
  activeId: string | null;
  onFocus: (insight: Insight) => void;
}) {
  const [open, setOpen] = useState(true);
  if (insights.length === 0) return null;
  return (
    <section aria-labelledby="insights-heading" className="shrink-0 border-b bg-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-1.5 md:px-6">
        <h2 id="insights-heading" className="text-table font-medium">Postřehy</h2>
        <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          <FlaskConical className="size-3" strokeWidth={1.75} aria-hidden="true" />
          Ukázka, odvozeno pravidly, ne AI model
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="ms-auto rounded px-1.5 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground"
        >
          {open ? "Skrýt" : "Zobrazit"}
        </button>
      </div>
      {open && (
        <ul className="grid gap-px px-2 pb-2 md:grid-cols-3 md:px-4">
          {insights.slice(0, 3).map((insight) => (
            <li key={insight.id}>
              <button
                type="button"
                aria-pressed={activeId === insight.id}
                onClick={() => onFocus(insight)}
                className="h-full w-full rounded-lg px-2 py-1.5 text-start transition-colors duration-150 hover:bg-muted aria-pressed:bg-primary-subtle"
              >
                <span className="block text-table font-medium">{insight.title}</span>
                {/* Phones keep only the headline so the items stay in view; AI analýza has the full text. */}
                <span className="mt-0.5 line-clamp-2 text-xs leading-normal text-muted-foreground max-md:hidden">{insight.detail}</span>
                <span className="tabular mt-1 block text-xs font-medium text-primary">
                  {activeId === insight.id ? "Zrušit výběr" : `Zobrazit ${countOf(insight.requirementIds.length, ITEMS)}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function matchesSearch(row: ComparisonRow, needle: string) {
  if (!needle) return true;
  const { product } = row;
  return [
    product.canonicalName,
    product.manufacturer,
    product.manufacturerPartNumber,
    product.ean ?? "",
    ...row.offers.flatMap((offer) => [offer.line.originalDescription, offer.line.originalSku ?? ""]),
  ].some((value) => value.toLocaleLowerCase("cs").includes(needle));
}

export function ComparisonTab({
  workspace,
  insights,
  initialStatus,
  selection,
  decisions,
  onOpenEvidence,
  onOpenMatching,
  onExportSelection,
}: {
  workspace: ProjectWorkspace;
  insights: Insight[];
  initialStatus: RowStatus | null;
  selection: EvidenceSelection | null;
  decisions: Record<string, Review>;
  onOpenEvidence: (requirementId: string, lineId?: string | null) => void;
  onOpenMatching: () => void;
  onExportSelection: (rows: ComparisonRow[]) => void;
}) {
  const { scenario } = useDemoState();
  const [search, setSearch] = useState("");
  const [supplierIds, setSupplierIds] = useState<string[]>(workspace.suppliers.map((supplier) => supplier.id));
  const [statuses, setStatuses] = useState<RowStatus[]>(initialStatus ? [initialStatus] : []);
  const [focus, setFocus] = useState<Insight | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const visibleSuppliers = workspace.suppliers.filter((supplier) => supplierIds.includes(supplier.id));
  const needle = search.trim().toLocaleLowerCase("cs");

  // Filtering suppliers re-runs the engine: best price and spread only consider who is shown.
  const comparison = useMemo(
    () => buildComparison(workspace, decisions, supplierIds),
    [workspace, decisions, supplierIds],
  );

  const rows = useMemo(
    () =>
      comparison.rows.filter(
        (row) =>
          matchesSearch(row, needle) &&
          (statuses.length === 0 || statuses.includes(row.status)) &&
          (!focus || focus.requirementIds.includes(row.requirement.id)),
      ),
    [comparison, needle, statuses, focus],
  );

  const columns = useMemo<Column[]>(() => {
    const priceColumns: Column[] = visibleSuppliers.map((supplier) => ({
      id: `supplier-${supplier.id}`,
      size: 108,
      sortUndefined: "last",
      sortFn: "basic",
      accessorFn: (row) => row.offers.find((offer) => offer.supplier.id === supplier.id)?.unitPrice ?? undefined,
      meta: { align: "end", flush: true, label: `Cena ${supplier.shortName}` },
      header: () => <SupplierHeading supplier={supplier} workspace={workspace} />,
      cell: ({ row: { original } }) => {
        const offer = original.offers.find((candidate) => candidate.supplier.id === supplier.id);
        if (!offer) {
          return (
            <span className="flex h-full min-h-11 flex-col items-end justify-center px-2.5 text-xs text-muted-foreground">
              Nenabízí
            </span>
          );
        }
        return (
          <OfferCell
            offer={offer}
            isBest={original.best?.line.id === offer.line.id}
            onOpen={() => onOpenEvidence(original.requirement.id, offer.line.id)}
          />
        );
      },
    }));

    return [
      {
        id: "select",
        size: 36,
        enableSorting: false,
        meta: { sticky: 0, label: "Výběr" },
        header: ({ table }) => (
          <Checkbox
            aria-label="Vybrat všechny zobrazené položky"
            checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? "indeterminate" : false}
            onCheckedChange={(value) => table.toggleAllRowsSelected(value === true)}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label={`Vybrat ${row.original.product.canonicalName}`}
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(value === true)}
          />
        ),
      },
      {
        id: "product",
        size: 196,
        accessorFn: (row) => row.product.canonicalName,
        sortFn: (a, b) => a.original.product.canonicalName.localeCompare(b.original.product.canonicalName, "cs"),
        meta: { sticky: 36, label: "Produkt" },
        header: "Produkt",
        cell: ({ row: { original } }) => (
          <button
            type="button"
            onClick={() => onOpenEvidence(original.requirement.id)}
            className="block w-full rounded-sm text-start underline-offset-2 hover:underline"
          >
            <span className="line-clamp-2 font-medium">{original.product.canonicalName}</span>
            <span className="block text-xs text-muted-foreground">{original.product.manufacturer}</span>
          </button>
        ),
      },
      {
        id: "sku",
        size: 144,
        accessorFn: (row) => row.product.manufacturerPartNumber,
        meta: { label: "Označení výrobce" },
        header: "Označení / SKU",
        cell: ({ row: { original } }) => (
          <span title={original.product.ean ? `EAN ${original.product.ean}` : "EAN není k dispozici"}>
            <span className="block truncate font-mono text-xs">{original.product.manufacturerPartNumber}</span>
            <span className="tabular block truncate font-mono text-xs text-muted-foreground">{original.product.ean ?? "bez EAN"}</span>
          </span>
        ),
      },
      {
        id: "quantity",
        sortFn: "basic",
        size: 88,
        accessorFn: (row) => row.requirement.requiredQuantity,
        meta: { align: "end", label: "Požadované množství" },
        header: "Množství",
        cell: ({ row: { original } }) => (
          <span className="tabular whitespace-nowrap">
            {formatQuantity(original.requirement.requiredQuantity, original.requirement.requiredUnit)}
          </span>
        ),
      },
      {
        id: "best",
        sortFn: "basic",
        size: 124,
        sortUndefined: "last",
        accessorFn: (row) => row.best?.unitPrice ?? undefined,
        meta: { align: "end", tint: true, label: "Nejnižší srovnatelná cena" },
        header: () => <span className="block leading-tight">Nejnižší cena</span>,
        cell: ({ row: { original } }) =>
          original.best ? (
            <button
              type="button"
              aria-label={`Nejnižší cena ${formatCzk(original.best.unitPrice as number)} za ${original.best.unit} od ${original.best.supplier.shortName}. Zobrazit zdroj`}
              onClick={() => onOpenEvidence(original.requirement.id, original.best?.line.id)}
              className="block w-full rounded-sm text-end underline-offset-2 hover:underline"
            >
              <span className="tabular block font-medium whitespace-nowrap">
                {formatCzk(original.best.unitPrice as number)}/{original.best.unit}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{original.best.supplier.shortName}</span>
            </button>
          ) : (
            <span className="text-xs text-muted-foreground">Nelze určit</span>
          ),
      },
      {
        id: "spread",
        sortFn: "basic",
        size: 72,
        sortUndefined: "last",
        accessorFn: (row) => row.spreadPercent ?? undefined,
        meta: { align: "end", label: "Rozdíl mezi nejnižší a nejvyšší srovnatelnou cenou" },
        header: "Rozdíl",
        cell: ({ row: { original } }) =>
          original.spreadPercent === null ? (
            <span className="text-muted-foreground" title="Není s čím srovnat">
              —<span className="sr-only">Není s čím srovnat</span>
            </span>
          ) : (
            <span title="Rozdíl nejvyšší a nejnižší srovnatelné ceny při požadovaném množství">
              <span className="tabular block whitespace-nowrap">{formatPercent(original.spreadPercent)}</span>
              <span className="tabular block text-xs whitespace-nowrap text-muted-foreground">
                {formatWholeCzk(original.spreadTotal as number)}
              </span>
            </span>
          ),
      },
      {
        id: "status",
        sortFn: "basic",
        size: 116,
        accessorFn: (row) => STATUS_ORDER[row.status],
        meta: { label: "Stav" },
        header: "Stav",
        cell: ({ row: { original } }) => <RowStatusLabel status={original.status} />,
      },
      ...priceColumns,
      {
        id: "actions",
        size: 40,
        enableSorting: false,
        meta: { label: "Akce" },
        header: () => <span className="sr-only">Akce</span>,
        cell: ({ row: { original } }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Akce pro ${original.product.canonicalName}`}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => onOpenEvidence(original.requirement.id)}>
                <FileSearch aria-hidden="true" />
                Zobrazit důkazy
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenMatching}>
                <GitCompareArrows aria-hidden="true" />
                Otevřít párování
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  void navigator.clipboard
                    ?.writeText(original.product.manufacturerPartNumber)
                    .then(() => toast("Označení výrobce zkopírováno"));
                }}
              >
                <Copy aria-hidden="true" />
                Kopírovat označení
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visibleSuppliers derives from supplierIds
  }, [supplierIds, workspace, onOpenEvidence, onOpenMatching]);

  const table = useTable({
    features,
    data: rows,
    columns,
    state: { sorting, rowSelection },
    getRowId: (row) => row.requirement.id,
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    // Cheapest first is the useful first click on a price column.
    sortDescFirst: false,
  });

  const sortedRows = table.getRowModel().rows;
  const selectedRows = table.getSelectedRowModel().rows.map((row) => row.original);
  const filtersActive = needle !== "" || statuses.length > 0 || focus !== null || supplierIds.length < workspace.suppliers.length;

  function clearFilters() {
    setSearch("");
    setStatuses([]);
    setFocus(null);
    setSupplierIds(workspace.suppliers.map((supplier) => supplier.id));
  }

  if (scenario === "error") {
    return (
      <StateMessage
        role="alert"
        icon={CloudOff}
        title="Porovnání se nepodařilo načíst"
        description="Data nabídek teď nejsou dostupná. Vaše rozhodnutí o shodách zůstala uložená. Zkuste načtení zopakovat."
      >
        <Button variant="outline" onClick={() => demoActions.setScenario("normal")}>Načíst znovu</Button>
      </StateMessage>
    );
  }
  if (scenario === "loading") {
    return (
      <div role="status" aria-label="Načítám porovnání" className="space-y-2 p-4 md:p-6">
        <Skeleton className="h-9 max-w-md" />
        {[0, 1, 2, 3, 4, 5, 6].map((key) => (
          <Skeleton key={key} className="h-11" />
        ))}
      </div>
    );
  }

  return (
    <>
      <InsightsStrip
        insights={insights}
        activeId={focus?.id ?? null}
        onFocus={(insight) => setFocus((current) => (current?.id === insight.id ? null : insight))}
      />

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4 py-2 md:px-6">
        {selectedRows.length > 0 ? (
          <>
            <span className="tabular text-sm font-medium">Vybráno: {selectedRows.length}</span>
            <Button variant="outline" size="lg" className="px-2.5" onClick={() => onExportSelection(selectedRows)}>
              <Download aria-hidden="true" />
              Exportovat výběr
            </Button>
            <Button variant="ghost" size="lg" className="px-2.5" onClick={() => setRowSelection({})}>
              Zrušit výběr
            </Button>
          </>
        ) : (
          <>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Hledat produkt, kód nebo popis"
                placeholder="CYKY, EM-LS6-B16-1, jistič…"
                className="h-9 ps-8 text-base md:text-sm"
              />
            </div>
            <FilterMenu
              label="Dodavatelé"
              count={supplierIds.length < workspace.suppliers.length ? supplierIds.length : 0}
            >
              {workspace.suppliers.map((supplier) => (
                <DropdownMenuCheckboxItem
                  key={supplier.id}
                  checked={supplierIds.includes(supplier.id)}
                  // Keep the menu open so several suppliers can be toggled in a row.
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    setSupplierIds((current) =>
                      checked ? [...current, supplier.id] : current.filter((id) => id !== supplier.id),
                    )
                  }
                >
                  {supplier.name}
                </DropdownMenuCheckboxItem>
              ))}
            </FilterMenu>
            <FilterMenu label="Stav" count={statuses.length}>
              {STATUSES.map((status) => (
                <DropdownMenuCheckboxItem
                  key={status}
                  checked={statuses.includes(status)}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    setStatuses((current) => (checked ? [...current, status] : current.filter((item) => item !== status)))
                  }
                >
                  {ROW_STATUS_LABEL[status]}
                </DropdownMenuCheckboxItem>
              ))}
            </FilterMenu>
            {/* Tables have header sorting; phones get the card view, so sorting needs its own control there. */}
            <div className="md:hidden">
              <Select
                value={sorting[0]?.id ?? "none"}
                onValueChange={(value) => setSorting(value === "none" ? [] : [{ id: value, desc: value === "spread" }])}
              >
                <SelectTrigger aria-label="Řadit podle" className="h-10 w-36">
                  <SelectValue placeholder="Řadit podle" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Výchozí pořadí</SelectItem>
                  {SORT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {filtersActive && (
              <Button variant="ghost" size="lg" className="px-2.5" onClick={clearFilters}>
                <X aria-hidden="true" />
                Zrušit filtry
              </Button>
            )}
            <p role="status" className="tabular ms-auto text-table text-muted-foreground">
              {filtersActive ? `${rows.length} z ${countOf(comparison.rows.length, ITEMS)}` : countOf(rows.length, ITEMS)}
            </p>
          </>
        )}
      </div>

      {rows.length === 0 ? (
        <StateMessage
          icon={SearchX}
          title={needle ? `Pro „${search.trim()}“ jsme nic nenašli` : "Filtrům neodpovídá žádná položka"}
          description="Hledejte podle názvu, označení výrobce nebo popisu v nabídce, případně upravte filtry."
          className="bg-background"
        >
          <Button variant="outline" onClick={clearFilters}>Zrušit filtry</Button>
        </StateMessage>
      ) : (
        <>
          {/* Phone: condensed cards instead of a table shrunk until it is unreadable. */}
          <ul className="divide-y bg-card md:hidden">
            {sortedRows.map(({ original }) => (
              <li key={original.requirement.id}>
                <button
                  type="button"
                  onClick={() => onOpenEvidence(original.requirement.id)}
                  className="block w-full px-4 py-3 text-start active:bg-muted"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-sm font-medium">{original.product.canonicalName}</span>
                    <span className="tabular shrink-0 text-end text-sm font-medium">
                      {original.best ? (
                        <>
                          {formatCzk(original.best.unitPrice as number)}/{original.best.unit}
                        </>
                      ) : (
                        <span className="font-normal text-muted-foreground">Nelze určit</span>
                      )}
                    </span>
                  </span>
                  <span className="mt-1 flex items-center justify-between gap-3">
                    <span className="tabular min-w-0 truncate text-xs text-muted-foreground">
                      {formatQuantity(original.requirement.requiredQuantity, original.requirement.requiredUnit)} · {countOf(original.offers.length, { one: "nabídka", few: "nabídky", other: "nabídek" })}
                      {original.best ? ` · ${original.best.supplier.shortName}` : ""}
                    </span>
                    <RowStatusLabel status={original.status} />
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <ActiveLineContext.Provider value={selection?.lineId ?? null}>
          <div className="hidden min-h-0 flex-1 overflow-auto overscroll-contain bg-card md:block" tabIndex={0} role="region" aria-label="Tabulka porovnání, posouvejte vodorovně pro další dodavatele">
            {/* Spare width lets the last columns scroll out from under an open evidence panel. */}
            <div className={cn("w-max", selection && "lg:pe-[440px]")}>
              <table style={{ width: table.getTotalSize() }} className="table-fixed border-separate border-spacing-0 text-table">
                <caption className="sr-only">
                  Porovnání nabídek podle produktů. Kliknutím na cenu zobrazíte její zdroj v dokumentu.
                </caption>
                <colgroup>
                  {table.getAllLeafColumns().map((column) => (
                    <col key={column.id} style={{ width: column.getSize() }} />
                  ))}
                </colgroup>
                <thead>
                  {table.getHeaderGroups().map((group) => (
                    <tr key={group.id}>
                      {group.headers.map((header) => {
                        const meta = header.column.columnDef.meta;
                        const sorted = header.column.getIsSorted();
                        const content = <table.FlexRender header={header} />;
                        return (
                          <th
                            key={header.id}
                            scope="col"
                            aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                            style={meta?.sticky !== undefined ? { insetInlineStart: meta.sticky } : undefined}
                            className={cn(
                              "sticky top-0 z-20 h-11 border-e border-b bg-card px-2.5 align-middle font-medium text-muted-foreground last:border-e-0",
                              meta?.align === "end" ? "text-end" : "text-start",
                              meta?.sticky !== undefined && "z-30",
                              meta?.sticky === 36 && "shadow-[1px_0_0_var(--border)]",
                              meta?.tint && "best-column",
                            )}
                          >
                            {header.column.getCanSort() ? (
                              <button
                                type="button"
                                title={meta?.label}
                                onClick={header.column.getToggleSortingHandler()}
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-sm transition-colors duration-150 hover:text-foreground",
                                  meta?.align === "end" && "flex-row-reverse text-end",
                                  sorted && "text-foreground",
                                )}
                              >
                                {content}
                                <SortIcon direction={sorted} />
                              </button>
                            ) : (
                              content
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {sortedRows.map((row) => {
                    const active = selection?.requirementId === row.original.requirement.id;
                    return (
                      <tr
                        key={row.id}
                        data-active={active || undefined}
                        onClick={(event) => {
                          // Rows are a pointer shortcut; the product button is the keyboard path.
                          if ((event.target as HTMLElement).closest("button, a, input, [role=menuitem], [role=checkbox]")) return;
                          onOpenEvidence(row.original.requirement.id);
                        }}
                        className="group/row cursor-pointer"
                      >
                        {row.getAllCells().map((cell) => {
                          const meta = cell.column.columnDef.meta;
                          return (
                            <td
                              key={cell.id}
                              style={meta?.sticky !== undefined ? { insetInlineStart: meta.sticky } : undefined}
                              className={cn(
                                "h-12 border-e border-b bg-card align-middle transition-colors duration-150 group-last/row:border-b-0 group-hover/row:bg-muted last:border-e-0 group-data-active/row:bg-primary-subtle",
                                meta?.flush ? "p-0" : "px-2.5 py-1.5",
                                meta?.align === "end" && "text-end",
                                meta?.sticky !== undefined && "sticky z-10",
                                meta?.sticky === 36 && "shadow-[1px_0_0_var(--border)]",
                                meta?.tint && "best-column",
                              )}
                            >
                              <table.FlexRender cell={cell} />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          </ActiveLineContext.Provider>
        </>
      )}
    </>
  );
}
