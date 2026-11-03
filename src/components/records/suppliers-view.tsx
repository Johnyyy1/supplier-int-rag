"use client";
import Link from "next/link";
import { useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { DocumentStatusLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/app-dialog";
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
            <Link
              href="/suppliers"
              className="text-sm text-muted-foreground hover:underline"
            >
              ← Dodavatelé
            </Link>
            <Header
              title={supplier.name}
              description={`${offerCount(supplier.id)} nabídek · ${supplierProjects(supplier.id, records).length} projektů`}
              action={
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => edit(supplier)}>
                    <Pencil aria-hidden />
                    Upravit
                  </Button>
                  {menu(supplier)}
                </div>
              }
            />
            <DemoNote />
            <section className="grid gap-6 border-y py-5 md:grid-cols-2">
              <div>
                <h2 className="mb-3 text-sm font-medium">Kontaktní údaje</h2>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Osoba</dt>
                  <dd>{supplier.contactPerson || "Neuvedeno"}</dd>
                  <dt className="text-muted-foreground">E-mail</dt>
                  <dd className="wrap-anywhere">
                    {supplier.email ? (
                      <a
                        className="hover:underline"
                        href={`mailto:${supplier.email}`}
                      >
                        {supplier.email}
                      </a>
                    ) : (
                      "Neuvedeno"
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Telefon</dt>
                  <dd>{supplier.phone || "Neuvedeno"}</dd>
                  <dt className="text-muted-foreground">Web</dt>
                  <dd className="wrap-anywhere">
                    {supplier.website ? (
                      <a
                        href={supplier.website}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:underline"
                      >
                        {supplier.website}
                      </a>
                    ) : (
                      "Neuvedeno"
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Poslední dokument</dt>
                  <dd>
                    {supplierActivity(supplier.id, records)
                      ? formatDate(supplierActivity(supplier.id, records)!)
                      : "Žádná aktivita"}
                  </dd>
                </dl>
              </div>
              <div>
                <h2 className="mb-3 text-sm font-medium">Interní poznámky</h2>
                <p className="text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                  {supplier.notes || "Zatím bez poznámek."}
                </p>
              </div>
            </section>
            <section>
              <h2 className="mb-3 text-base font-medium">
                Související projekty
              </h2>
              <div className="flex flex-wrap gap-2">
                {supplierProjects(supplier.id, records).map((p) => (
                  <Button
                    key={p.id}
                    asChild
                    variant="outline"
                    className="h-auto min-h-10 whitespace-normal text-left"
                  >
                    <Link href={`/projects/${p.id}`}>{p.name}</Link>
                  </Button>
                ))}
                {!supplierProjects(supplier.id, records).length && (
                  <p className="text-sm text-muted-foreground">
                    Dodavatel zatím není přiřazen k projektu.
                  </p>
                )}
              </div>
            </section>
            <section>
              <h2 className="mb-3 text-base font-medium">
                Nabídky{" "}
                <span className="ml-1 text-muted-foreground tabular-nums">
                  {offerCount(supplier.id)}
                </span>
              </h2>
              <div className="divide-y rounded-xl border">
                {records.offers
                  .filter((o) => o.supplierId === supplier.id)
                  .map((o) => {
                    const d = records.documents.find(
                      (d) => d.id === o.sourceDocumentId,
                    );
                    return (
                      <div
                        key={o.id}
                        className="flex flex-wrap justify-between gap-3 p-4 text-sm"
                      >
                        <div className="min-w-0">
                          <Link
                            className="font-medium hover:underline"
                            href={`/projects/${o.projectId}?tab=comparison`}
                          >
                            {
                              records.projects.find((p) => p.id === o.projectId)
                                ?.name
                            }
                          </Link>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Platnost {formatDate(o.validFrom)} –{" "}
                            {formatDate(o.validUntil)} · {o.currency}
                          </p>
                        </div>
                        {d ? (
                          <Link
                            className="max-w-full wrap-anywhere text-muted-foreground hover:underline"
                            href={`/documents/${d.id}`}
                          >
                            {d.filename}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">
                            Bez zdrojového dokumentu
                          </span>
                        )}
                        <div className="w-full">
                          {d ? (
                            <DocumentStatusLabel status={d.processingStatus} />
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              Stav nabídky není zaznamenán.
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                {!offerCount(supplier.id) && (
                  <p className="p-5 text-sm text-muted-foreground">
                    Zatím bez nabídek. Evidence souboru sama nabídku nevytváří.
                  </p>
                )}
              </div>
            </section>
            <section>
              <h2 className="mb-3 text-base font-medium">Dokumenty</h2>
              <DocumentsTable documents={docs} records={records} />
            </section>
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
            <div className="overflow-hidden rounded-xl border bg-card">
              <table className="w-full table-fixed text-left text-sm">
                <caption className="sr-only">Adresář dodavatelů</caption>
                <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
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
                          <span
                            aria-hidden
                            className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/60 text-xs font-medium"
                          >
                            {s.shortName.slice(0, 2).toLocaleUpperCase("cs")}
                          </span>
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
