"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, FileText, FolderOpen, Plus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { DocumentStatusLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/app-dialog";
import { SectionHeader } from "@/components/ui/section-header";
import { demoActions } from "@/lib/demo/store";
import type { Supplier } from "@/lib/domain/types";
import {
  normalize,
  supplierActivity,
  supplierProjects,
  canDeleteSupplier,
} from "@/lib/records";
import { formatDate } from "@/lib/format";
import { useRecords } from "./use-records";
import { SupplierDialog } from "./supplier-dialog";
import { DocumentsTable } from "./documents-view";
import {
  BackLink,
  Header,
  DemoNote,
  SearchField,
  Filter,
  Empty,
  RecordState,
  Row,
  RowMenu,
  pageClass,
} from "./record-ui";

const th = "px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap text-muted-foreground";
const td = "px-3 py-2.5 align-top";

/** Two-letter supplier monogram, shared by the directory and the detail header. */
function Initials({ name, large }: { name: string; large?: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center border bg-hover/60 font-semibold text-muted-foreground ${large ? "size-12 rounded-xl text-sm" : "size-9 rounded-lg text-xs"}`}
    >
      {name.slice(0, 2).toLocaleUpperCase("cs")}
    </span>
  );
}

export function SuppliersView({ id }: { id?: string }) {
  const records = useRecords();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("name");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  function edit(supplier: Supplier | "new") {
    setEditing(supplier);
    setEditorVersion((v) => v + 1);
    setEditorOpen(true);
  }
  function confirmDelete(supplier: Supplier) {
    setDeleting(supplier);
    setDeleteOpen(true);
  }
  const [deleting, setDeleting] = useState<Supplier | null>(null);
  const offerCount = (id: string) =>
    records.offers.filter((o) => o.supplierId === id).length;
  const filtered = records.suppliers
    .filter(
      (s) =>
        normalize(s.name).includes(normalize(query)) &&
        (filter === "all" ||
          (filter === "active"
            ? supplierProjects(s.id, records).length > 0
            : supplierProjects(s.id, records).length === 0)),
    )
    .sort((a, b) =>
      sort === "offers"
        ? offerCount(b.id) - offerCount(a.id) ||
          a.name.localeCompare(b.name, "cs")
        : sort === "activity"
          ? (supplierActivity(b.id, records) ?? "").localeCompare(
              supplierActivity(a.id, records) ?? "",
            )
          : sort === "name-desc"
            ? b.name.localeCompare(a.name, "cs")
            : a.name.localeCompare(b.name, "cs"),
    );
  const supplier = records.suppliers.find((s) => s.id === id);
  const menu = (s: Supplier) => (
    <RowMenu href={`/suppliers/${encodeURIComponent(s.id)}`} label={s.name}>
      <DropdownMenuItem onSelect={() => edit(s)}>
        <Pencil aria-hidden />
        Upravit dodavatele
      </DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onSelect={() => confirmDelete(s)}>
        <Trash2 aria-hidden />
        Odstranit dodavatele
      </DropdownMenuItem>
    </RowMenu>
  );
  const docs = records.documents.filter((d) => d.supplierId === id);
  const projects = supplier ? supplierProjects(supplier.id, records) : [];
  const activity = supplier ? supplierActivity(supplier.id, records) : null;
  return (
    <RecordState>
      <div className={pageClass}>
        {id && !supplier ? (
          <>
            <Header
              title="Dodavatele jsme nenašli"
              description="Záznam mohl být odstraněn nebo patří do jiného prohlížeče."
            />
            <Button asChild variant="outline">
              <Link href="/suppliers">Zpět na dodavatele</Link>
            </Button>
          </>
        ) : supplier ? (
          <>
            <header className="space-y-2">
              <BackLink href="/suppliers">Dodavatelé</BackLink>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3.5">
                  <Initials name={supplier.shortName} large />
                  <div className="min-w-0">
                    <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] wrap-anywhere">
                      {supplier.name}
                    </h1>
                    <p className="tabular mt-1 text-table text-muted-foreground">
                      {offerCount(supplier.id)} nabídek · {projects.length} projektů ·{" "}
                      {activity ? `poslední dokument ${formatDate(activity)}` : "bez aktivity"}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => edit(supplier)}>
                    <Pencil aria-hidden />
                    Upravit
                  </Button>
                  {menu(supplier)}
                </div>
              </div>
            </header>
            <div className="grid gap-4 md:grid-cols-2">
              <section aria-labelledby="contact-heading" className="card overflow-hidden">
                <SectionHeader as="h2" id="contact-heading" title="Kontaktní údaje" />
                <dl className="divide-y border-t text-sm">
                  {[
                    ["Osoba", supplier.contactPerson],
                    ["E-mail", supplier.email && <a className="rounded-sm text-primary underline-offset-4 hover:underline" href={`mailto:${supplier.email}`}>{supplier.email}</a>],
                    ["Telefon", supplier.phone && <a className="tabular rounded-sm underline-offset-4 hover:underline" href={`tel:${supplier.phone.replace(/\s/g, "")}`}>{supplier.phone}</a>],
                    ["Web", supplier.website && <a href={supplier.website} target="_blank" rel="noreferrer" className="rounded-sm text-primary underline-offset-4 hover:underline">{supplier.website}</a>],
                  ].map(([label, value]) => (
                    <div key={label as string} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 px-4 py-2.5 sm:px-5">
                      <dt className="text-table text-muted-foreground">{label}</dt>
                      <dd className="wrap-anywhere">{value || <span className="text-muted-foreground">Neuvedeno</span>}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              <section aria-labelledby="notes-heading" className="card overflow-hidden">
                <SectionHeader as="h2" id="notes-heading" title="Interní poznámky" />
                <p className="border-t px-4 py-3 text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground sm:px-5">
                  {supplier.notes || "Zatím bez poznámek."}
                </p>
              </section>
            </div>
            <section aria-labelledby="projects-heading" className="card overflow-hidden">
              <SectionHeader
                as="h2"
                id="projects-heading"
                title={<>Související projekty <span className="tabular font-normal text-muted-foreground">({projects.length})</span></>}
              />
              {projects.length ? (
                <ul className="divide-y border-t">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <Link
                        href={`/projects/${p.id}`}
                        className="row group flex items-center gap-3 px-4 py-3 text-sm font-medium hover:bg-hover/50 focus-visible:-outline-offset-2 sm:px-5"
                      >
                        <FolderOpen aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 wrap-anywhere">{p.name}</span>
                        <ChevronRight aria-hidden className="nudge size-4 shrink-0 text-muted-foreground group-hover:translate-x-0.5" />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">
                  Dodavatel zatím není přiřazen k projektu.
                </p>
              )}
            </section>
            <section aria-labelledby="offers-heading" className="card overflow-hidden">
              <SectionHeader
                as="h2"
                id="offers-heading"
                title={<>Nabídky <span className="tabular font-normal text-muted-foreground">({offerCount(supplier.id)})</span></>}
                meta="Platnost a zdrojový dokument každé nabídky."
              />
              {offerCount(supplier.id) ? (
                <div role="group" aria-labelledby="offers-heading" tabIndex={0} className="overflow-x-auto border-t focus-visible:-outline-offset-2">
                  <table className="w-full min-w-[720px] text-table">
                    <thead className="bg-hover/60">
                      <tr>
                        <th scope="col" className={`${th} ps-4 sm:ps-5`}>Projekt</th>
                        <th scope="col" className={th}>Platnost</th>
                        <th scope="col" className={th}>Měna</th>
                        <th scope="col" className={th}>Zdrojový dokument</th>
                        <th scope="col" className={`${th} pe-4 sm:pe-5`}>Stav</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {records.offers
                        .filter((o) => o.supplierId === supplier.id)
                        .map((o) => {
                          const d = records.documents.find((d) => d.id === o.sourceDocumentId);
                          return (
                            <tr key={o.id} className="row hover:bg-hover/50">
                              <td className={`${td} ps-4 font-medium sm:ps-5`}>
                                <Link className="rounded-sm underline-offset-4 hover:underline" href={`/projects/${o.projectId}?tab=comparison`}>
                                  {records.projects.find((p) => p.id === o.projectId)?.name}
                                </Link>
                              </td>
                              <td className={`${td} tabular whitespace-nowrap`}>
                                {formatDate(o.validFrom)} – {formatDate(o.validUntil)}
                              </td>
                              <td className={`${td} num`}>{o.currency}</td>
                              <td className={td}>
                                {d ? (
                                  <Link className="inline-flex max-w-full items-center gap-1.5 rounded-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" href={`/documents/${d.id}`}>
                                    <FileText aria-hidden className="size-3.5 shrink-0" />
                                    <span className="wrap-anywhere">{d.filename}</span>
                                  </Link>
                                ) : (
                                  <span className="text-muted-foreground">Bez zdrojového dokumentu</span>
                                )}
                              </td>
                              <td className={`${td} pe-4 sm:pe-5`}>
                                {d ? (
                                  <DocumentStatusLabel status={d.processingStatus} />
                                ) : (
                                  <span className="text-muted-foreground">Stav nabídky není zaznamenán.</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">
                  Zatím bez nabídek. Evidence souboru sama nabídku nevytváří.
                </p>
              )}
            </section>
            <DocumentsTable documents={docs} records={records}>
              <SectionHeader
                as="h2"
                id="documents-heading"
                title={<>Dokumenty <span className="tabular font-normal text-muted-foreground">({docs.length})</span></>}
              />
            </DocumentsTable>
            <DemoNote />
          </>
        ) : (
          <>
            <Header
              title="Dodavatelé"
              description="Spravujte dodavatele a jejich nabídky napříč projekty."
              action={
                <Button onClick={() => edit("new")}>
                  <Plus aria-hidden />
                  Nový dodavatel
                </Button>
              }
            />
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
              <span>
                <strong className="font-medium text-foreground tabular-nums">
                  {records.suppliers.length}
                </strong>{" "}
                dodavatelů
              </span>
              <span>
                <strong className="font-medium text-foreground tabular-nums">
                  {
                    records.suppliers.filter(
                      (s) => supplierProjects(s.id, records).length,
                    ).length
                  }
                </strong>{" "}
                v projektech
              </span>
              <span>
                <strong className="font-medium text-foreground tabular-nums">
                  {records.offers.length}
                </strong>{" "}
                nabídek
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <SearchField
                value={query}
                onChange={setQuery}
                label="Hledat dodavatele…"
              />
              <Filter
                label="Účast v projektech"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "Všichni dodavatelé" },
                  { value: "active", label: "V projektech" },
                  { value: "unused", label: "Bez projektů" },
                ]}
              />
              <Filter
                label="Řadit dodavatele"
                value={sort}
                onChange={setSort}
                options={[
                  { value: "name", label: "Název A–Z" },
                  { value: "name-desc", label: "Název Z–A" },
                  { value: "offers", label: "Nejvíce nabídek" },
                  { value: "activity", label: "Poslední aktivita" },
                ]}
              />
            </div>
            <div className="overflow-hidden card">
              <table className="w-full table-fixed text-left text-sm">
                <caption className="sr-only">Adresář dodavatelů</caption>
                <thead className="border-b bg-hover/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Dodavatel</th>
                    <th className="hidden w-24 p-3 text-right font-medium sm:table-cell">
                      Nabídky
                    </th>
                    <th className="hidden w-24 p-3 text-right font-medium md:table-cell">
                      Projekty
                    </th>
                    <th className="hidden w-40 p-3 font-medium lg:table-cell">
                      Poslední aktivita
                    </th>
                    <th className="w-14">
                      <span className="sr-only">Akce</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s) => (
                    <Row key={s.id} href={`/suppliers/${s.id}`}>
                      <td className="px-4 py-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <Initials name={s.shortName} />
                          <div className="min-w-0">
                            <Link
                              href={`/suppliers/${encodeURIComponent(s.id)}`}
                              className="block truncate font-medium hover:underline"
                            >
                              {s.name}
                            </Link>
                            <p className="mt-0.5 text-xs text-muted-foreground sm:hidden">
                              Nabídky: {offerCount(s.id)} · Projekty:{" "}
                              {supplierProjects(s.id, records).length}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden p-3 text-right tabular-nums sm:table-cell">
                        {offerCount(s.id)}
                      </td>
                      <td className="hidden p-3 text-right tabular-nums md:table-cell">
                        {supplierProjects(s.id, records).length}
                      </td>
                      <td className="hidden p-3 text-xs text-muted-foreground tabular-nums lg:table-cell">
                        {supplierActivity(s.id, records)
                          ? formatDate(supplierActivity(s.id, records)!)
                          : "Bez aktivity"}
                      </td>
                      <td>{menu(s)}</td>
                    </Row>
                  ))}
                </tbody>
              </table>
              {!filtered.length && (
                <Empty
                  query={query}
                  title="Zatím tu nejsou žádní dodavatelé"
                  reset={
                    query || filter !== "all"
                      ? () => {
                          setQuery("");
                          setFilter("all");
                        }
                      : undefined
                  }
                >
                  <Button onClick={() => edit("new")}>Nový dodavatel</Button>
                </Empty>
              )}
            </div>
            <p
              role="status"
              className="text-xs text-muted-foreground tabular-nums"
            >
              Zobrazeno {filtered.length} z {records.suppliers.length}
            </p>
            <DemoNote />
          </>
        )}
        {editing && (
          <SupplierDialog
            key={editorVersion}
            supplier={editing === "new" ? undefined : editing}
            open={editorOpen}
            onOpenChange={setEditorOpen}
          />
        )}
        {deleting && (
          <ConfirmDialog
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            title={
              canDeleteSupplier(deleting.id, records)
                ? `Odstranit ${deleting.name}?`
                : "Dodavatel má související záznamy"
            }
            description={
              canDeleteSupplier(deleting.id, records)
                ? "Dodavatel bude odstraněn z tohoto demo prostoru. Tuto akci nelze vrátit."
                : "Dodavatele nelze odstranit, protože má nabídky nebo dokumenty. Historie projektů zůstane zachována."
            }
            confirmLabel={
              canDeleteSupplier(deleting.id, records)
                ? "Odstranit dodavatele"
                : "Zachovat dodavatele"
            }
            destructive={canDeleteSupplier(deleting.id, records)}
            onConfirm={() => {
              if (canDeleteSupplier(deleting.id, records)) {
                demoActions.removeSupplier(deleting.id);
                toast("Dodavatel odstraněn");
                if (id) router.push("/suppliers");
              }
            }}
          />
        )}
      </div>
    </RecordState>
  );
}
