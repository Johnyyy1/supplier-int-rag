import { and, eq, inArray } from "drizzle-orm";
import { schema, getDb } from "../db/client.ts";
import { projectSources, readSnapshot } from "../matching/service.ts";
import { isUuid } from "../records.ts";
import { latestOfferTerms } from "./offer-terms.ts";
import { listRequests } from "./requests.ts";

/**
 * What the request builder and offer-terms editor need for one project:
 * canonical products seen in its offers with how many suppliers verifiably
 * offer each, the suppliers, and each offer's current commercial terms.
 */
export async function procurementCatalog(workspaceId: string, projectId: string) {
  if (!isUuid(projectId)) return null;
  const [project] = await getDb().select().from(schema.projects).where(and(eq(schema.projects.workspaceId, workspaceId), eq(schema.projects.id, projectId)));
  if (!project) return null;
  const { sp, products } = { sp: schema.supplierProducts, products: schema.products };
  const data = await readSnapshot(getDb(), async (tx) => {
    const sources = await projectSources(tx, workspaceId, projectId);
    const keys = [...new Set(sources.lines.map((l) => l.key))];
    const rows = keys.length ? await tx.select({ supplierId: sp.supplierId, identityKey: sp.identityKey, productId: sp.productId, status: sp.matchStatus })
      .from(sp).where(and(eq(sp.workspaceId, workspaceId), inArray(sp.identityKey, keys))) : [];
    const productIds = [...new Set(rows.map((r) => r.productId).filter((x): x is string => !!x))];
    const names = productIds.length ? await tx.select({ id: products.id, name: products.name, category: products.category, manufacturer: products.manufacturer, mpn: products.mpn })
      .from(products).where(and(eq(products.workspaceId, workspaceId), inArray(products.id, productIds))) : [];
    const terms = await latestOfferTerms(tx, workspaceId, sources.docs.map((d) => d.versionId));
    return { sources, rows, names, terms };
  });
  const present = new Set(data.sources.lines.map((l) => `${l.input.supplierId}:${l.key}`));
  const catalog = data.names.map((p) => {
    const members = data.rows.filter((r) => r.productId === p.id && present.has(`${r.supplierId}:${r.identityKey}`));
    const eligible = new Set(members.filter((m) => ["confirmed", "auto_linked", "distinct"].includes(m.status)).map((m) => m.supplierId));
    const open = new Set(members.filter((m) => m.status === "pending" || m.status === "unmatched").map((m) => m.supplierId));
    return { ...p, suppliers: eligible.size, unconfirmedSuppliers: [...open].filter((s) => !eligible.has(s)).length };
  }).sort((a, b) => b.suppliers - a.suppliers || a.name.localeCompare(b.name, "cs"));
  const suppliers = [...new Map(data.sources.docs.map((d) => [d.supplierId, { id: d.supplierId, name: d.supplierName }])).values()].sort((a, b) => a.name.localeCompare(b.name, "cs"));
  const offers = data.sources.docs.filter((d) => d.currentRunId).map((d) => {
    const t = data.terms.get(d.versionId);
    return {
      versionId: d.versionId, documentId: d.id, filename: d.filename, supplierId: d.supplierId, supplierName: d.supplierName, status: d.status,
      lines: data.sources.lines.filter((l) => l.source.versionId === d.versionId).map((l) => ({ sourceRowId: l.source.sourceRowId, description: l.input.description })),
      terms: t ? { id: t.id, terms: t.terms, note: t.note, actor: t.actor, createdAt: t.createdAt } : null,
    };
  });
  return { project: { id: project.id, name: project.name, baseCurrency: project.baseCurrency }, products: catalog, suppliers, offers, requests: await listRequests(workspaceId, projectId), processing: data.sources.processing };
}
export type ProcurementCatalog = NonNullable<Awaited<ReturnType<typeof procurementCatalog>>>;
