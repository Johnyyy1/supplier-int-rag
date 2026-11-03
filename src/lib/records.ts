import { demoWorkspaces } from "./repository.ts";
import { suppliers as seed } from "./demo/fixtures/suppliers.ts";
import type { DemoState } from "./demo/store";
import type { Supplier, SupplierDocument } from "./domain/types";

export const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("cs")
    .trim();
export function getRecords(state: DemoState) {
  const workspaces = state.scenario === "empty" ? [] : demoWorkspaces;
  const originals = Object.values(seed);
  const suppliers: Supplier[] = state.scenario === "empty" ? [] : originals;
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  Object.values(state.supplierEdits).forEach((s) => byId.set(s.id, s));
  const uploads = state.uploads.map((upload) => {
    const known = [...originals, ...byId.values()].find(
      (s) => normalize(s.name) === normalize(upload.supplierName),
    );
    const supplierId =
      upload.supplierId ??
      known?.id ??
      `local-${encodeURIComponent(normalize(upload.supplierName))}`;
    if (!byId.has(supplierId))
      byId.set(supplierId, {
        id: supplierId,
        workspaceId: originals[0].workspaceId,
        name: upload.supplierName,
        shortName: upload.supplierName,
      });
    return {
      ...upload,
      supplierId,
      processingStatus: "uploaded" as const,
      processingNote:
        "Uložena pouze metadata v tomto prohlížeči. Soubor nebyl odeslán ani zpracován.",
      version: 1,
      demoUpload: true,
    };
  });
  const documents: (SupplierDocument & { demoUpload?: boolean })[] = [
    ...workspaces.flatMap((w) => w.documents),
    ...uploads,
  ];
  const projects = [...workspaces.map((w) => w.project), ...state.drafts];
  const offers = workspaces.flatMap((w) => w.offers);
  return {
    suppliers: [...byId.values()].filter(
      (s) => !state.removedSuppliers.includes(s.id),
    ),
    documents,
    projects,
    offers,
    workspaces,
  };
}
export type Records = ReturnType<typeof getRecords>;
export function supplierActivity(id: string, records: Records) {
  return (
    records.documents
      .filter((d) => d.supplierId === id)
      .map((d) => d.uploadedAt)
      .sort()
      .at(-1) ?? null
  );
}
export function supplierProjects(id: string, records: Records) {
  const ids = new Set(
    [...records.documents, ...records.offers]
      .filter((r) => r.supplierId === id)
      .map((r) => r.projectId),
  );
  return records.projects.filter((p) => ids.has(p.id));
}
export function canDeleteSupplier(id: string, records: Records) {
  return (
    !demoWorkspaces.some(w => w.offers.some(o => o.supplierId === id) || w.documents.some(d => d.supplierId === id)) &&
    !records.offers.some((o) => o.supplierId === id) &&
    !records.documents.some((d) => d.supplierId === id)
  );
}
export function validateSupplier(supplier: Supplier, suppliers: Supplier[]) {
  const errors: Record<string, string> = {};
  if (!supplier.name.trim()) errors.name = "Zadejte název dodavatele.";
  else if (
    suppliers.some(
      (s) =>
        s.id !== supplier.id && normalize(s.name) === normalize(supplier.name),
    )
  )
    errors.name = "Dodavatel s tímto názvem už existuje.";
  if (supplier.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supplier.email))
    errors.email = "Zadejte platný e-mail, například jmeno@firma.cz.";
  if (supplier.website) {
    try {
      if (!["http:", "https:"].includes(new URL(supplier.website).protocol))
        throw Error();
    } catch {
      errors.website = "Zadejte adresu začínající https:// nebo http://.";
    }
  }
  return errors;
}
