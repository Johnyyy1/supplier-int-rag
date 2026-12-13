import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { RequestPayload } from "../../lib/procurement/terms.ts";
import { getDb, schema } from "../db/client.ts";
import { compare } from "../pipeline/numbers.ts";
import { BASE_UNITS, CURRENCIES } from "../pipeline/units.ts";
import { isUuid, RequestError } from "../records.ts";

/**
 * Structured procurement requests. Every edit appends an immutable version, so
 * a stored comparison can always cite the exact request it was computed for.
 * The same functions serve the UI routes and the read-only Copilot tools.
 */

const { procurementRequests: requests, procurementRequestVersions: versions, projects, products, suppliers } = schema;
type Reader = Pick<ReturnType<typeof getDb>, "select">;

export const LIMITS = { lines: 200, specs: 10, rates: 10, suppliers: 100 };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = z.string().regex(DATE).refine((v) => new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, "Neplatné datum.");
const DECIMAL = /^\d{1,12}(\.\d{1,6})?$/;
const decimal = z.string().trim().regex(DECIMAL, "Neplatné číslo.");
// Refinements run even when a field already failed its regex, so they must not assume a valid decimal.
const positive = (v: string) => DECIMAL.test(v) && compare(v, "0") > 0;
const currency = z.enum(CURRENCIES);

const Line = z.object({
  id: z.string().min(1).max(64),
  productId: z.uuid(),
  description: z.string().max(500),
  quantity: decimal,
  unit: z.enum(BASE_UNITS),
  requiredBy: date.nullable(),
  specifications: z.array(z.object({ attribute: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(100) }).strict()).max(LIMITS.specs),
  currentSupplierId: z.uuid().nullable(),
}).strict().superRefine((line, ctx) => {
  if (!positive(line.quantity)) ctx.addIssue({ code: "custom", message: `Množství u „${line.description}“ musí být větší než nula.` });
  if ((line.unit === "ks" || line.unit === "bal") && line.quantity.includes(".") && !/\.0+$/.test(line.quantity))
    ctx.addIssue({ code: "custom", message: `Množství v ${line.unit} musí být celé číslo („${line.description}“).` });
});

export const RequestPayloadSchema = z.object({
  currency,
  priceBasis: z.enum(["net", "gross"]),
  lines: z.array(Line).max(LIMITS.lines, `Nejvýše ${LIMITS.lines} řádků.`),
  preferredSupplierIds: z.array(z.uuid()).max(LIMITS.suppliers),
  excludedSupplierIds: z.array(z.uuid()).max(LIMITS.suppliers),
  maxSuppliers: z.number().int().min(1).max(20).nullable(),
  exchangeRates: z.array(z.object({ from: currency, to: currency, rate: decimal, source: z.string().trim().min(1).max(200), asOf: date }).strict()).max(LIMITS.rates),
  baselineSupplierId: z.uuid().nullable(),
  historicalCost: z.object({ amount: decimal, currency, priceBasis: z.enum(["net", "gross"]), source: z.string().trim().min(1).max(200), date }).strict().nullable(),
}).strict().superRefine((p, ctx) => {
  const ids = p.lines.map((l) => l.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Řádky požadavku musí mít jedinečné identifikátory." });
  const products = p.lines.map((l) => l.productId);
  if (new Set(products).size !== products.length) ctx.addIssue({ code: "custom", message: "Každý produkt může být v požadavku jen jednou; sečtěte množství." });
  if (p.preferredSupplierIds.some((id) => p.excludedSupplierIds.includes(id))) ctx.addIssue({ code: "custom", message: "Dodavatel nemůže být preferovaný i vyloučený." });
  for (const r of p.exchangeRates) {
    if (r.from === r.to) ctx.addIssue({ code: "custom", message: "Kurz musí převádět mezi dvěma různými měnami." });
    if (!positive(r.rate)) ctx.addIssue({ code: "custom", message: "Kurz musí být kladný." });
  }
  if (new Set(p.exchangeRates.map((r) => `${r.from}>${r.to}`)).size !== p.exchangeRates.length) ctx.addIssue({ code: "custom", message: "Každý měnový pár může mít jen jeden kurz." });
});

const CreateInput = z.object({ projectId: z.uuid(), name: z.string().trim().min(1).max(200), description: z.string().max(5000).optional() }).strict();
const UpdateInput = z.object({
  expectedVersion: z.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(5000),
  payload: RequestPayloadSchema,
  status: z.enum(["draft", "ready"]).optional(),
}).strict();

const firstIssue = (error: z.ZodError) => error.issues[0]?.message && !error.issues[0].message.startsWith("Invalid") ? error.issues[0].message : "Neplatný požadavek.";

/** References must point into the same workspace: products and suppliers of another workspace are indistinguishable from missing ones. */
async function checkReferences(db: Reader, workspaceId: string, payload: RequestPayload) {
  const productIds = [...new Set(payload.lines.map((l) => l.productId))];
  const supplierIds = [...new Set([...payload.preferredSupplierIds, ...payload.excludedSupplierIds, ...payload.lines.map((l) => l.currentSupplierId), payload.baselineSupplierId].filter((x): x is string => !!x))];
  const foundProducts = productIds.length ? await db.select({ id: products.id, name: products.name }).from(products).where(and(eq(products.workspaceId, workspaceId), inArray(products.id, productIds))) : [];
  if (foundProducts.length !== productIds.length) throw new RequestError(400, "Požadavek odkazuje na neexistující produkt.");
  const foundSuppliers = supplierIds.length ? await db.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.workspaceId, workspaceId), inArray(suppliers.id, supplierIds))) : [];
  if (foundSuppliers.length !== supplierIds.length) throw new RequestError(400, "Požadavek odkazuje na neexistujícího dodavatele.");
}

export const emptyPayload = (currency: RequestPayload["currency"]): RequestPayload => ({
  currency, priceBasis: "net", lines: [], preferredSupplierIds: [], excludedSupplierIds: [], maxSuppliers: null, exchangeRates: [], baselineSupplierId: null, historicalCost: null,
});

export async function createRequest(workspaceId: string, actor: string, raw: unknown) {
  const parsed = CreateInput.safeParse(raw);
  if (!parsed.success) throw new RequestError(400, firstIssue(parsed.error));
  const input = parsed.data;
  return getDb().transaction(async (tx) => {
    const [project] = await tx.select().from(projects).where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, input.projectId)));
    if (!project) throw new RequestError(404, "Projekt neexistuje.");
    const id = randomUUID();
    await tx.insert(requests).values({ id, workspaceId, projectId: project.id, name: input.name, createdBy: actor });
    await tx.insert(versions).values({ workspaceId, requestId: id, version: 1, name: input.name, description: input.description ?? "", payload: emptyPayload(project.baseCurrency as RequestPayload["currency"]), createdBy: actor });
    return { id };
  });
}

export async function updateRequest(workspaceId: string, actor: string, requestId: string, raw: unknown) {
  if (!isUuid(requestId)) throw new RequestError(404, "Požadavek neexistuje.");
  const parsed = UpdateInput.safeParse(raw);
  if (!parsed.success) throw new RequestError(400, firstIssue(parsed.error));
  const input = parsed.data;
  return getDb().transaction(async (tx) => {
    const [request] = await tx.select().from(requests).where(and(eq(requests.workspaceId, workspaceId), eq(requests.id, requestId))).for("update");
    if (!request) throw new RequestError(404, "Požadavek neexistuje.");
    if (request.status === "archived") throw new RequestError(409, "Archivovaný požadavek nelze upravit. Nejprve ho obnovte.");
    if (request.currentVersion !== input.expectedVersion) throw new RequestError(409, "Požadavek mezitím upravil někdo jiný. Obnovte stránku.");
    if (input.status === "ready" && !input.payload.lines.length) throw new RequestError(400, "Připravený požadavek musí mít alespoň jeden řádek.");
    await checkReferences(tx, workspaceId, input.payload);
    const version = request.currentVersion + 1;
    await tx.insert(versions).values({ workspaceId, requestId, version, name: input.name, description: input.description, payload: input.payload, createdBy: actor });
    await tx.update(requests).set({ name: input.name, currentVersion: version, status: input.status ?? request.status, updatedAt: new Date() }).where(eq(requests.id, requestId));
    return { version };
  });
}

export async function duplicateRequest(workspaceId: string, actor: string, requestId: string) {
  const source = await getRequest(workspaceId, requestId);
  if (!source) throw new RequestError(404, "Požadavek neexistuje.");
  return getDb().transaction(async (tx) => {
    const id = randomUUID();
    const name = `Kopie – ${source.request.name}`.slice(0, 200);
    await tx.insert(requests).values({ id, workspaceId, projectId: source.request.projectId, name, createdBy: actor, duplicatedFrom: source.request.id });
    await tx.insert(versions).values({ workspaceId, requestId: id, version: 1, name, description: source.current.description, payload: source.current.payload, createdBy: actor });
    return { id };
  });
}

export async function setArchived(workspaceId: string, requestId: string, archived: boolean) {
  if (!isUuid(requestId)) throw new RequestError(404, "Požadavek neexistuje.");
  const [row] = await getDb().update(requests).set({ status: archived ? "archived" : "draft", archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(and(eq(requests.workspaceId, workspaceId), eq(requests.id, requestId))).returning({ id: requests.id });
  if (!row) throw new RequestError(404, "Požadavek neexistuje.");
}

export async function getRequest(workspaceId: string, requestId: string, db: Reader = getDb()) {
  if (!isUuid(requestId)) return null;
  const [request] = await db.select().from(requests).where(and(eq(requests.workspaceId, workspaceId), eq(requests.id, requestId)));
  if (!request) return null;
  const history = await db.select({ id: versions.id, version: versions.version, name: versions.name, createdBy: versions.createdBy, createdAt: versions.createdAt })
    .from(versions).where(and(eq(versions.workspaceId, workspaceId), eq(versions.requestId, requestId))).orderBy(desc(versions.version));
  const [current] = await db.select().from(versions).where(and(eq(versions.workspaceId, workspaceId), eq(versions.requestId, requestId), eq(versions.version, request.currentVersion)));
  return { request, current, history };
}

export async function listRequests(workspaceId: string, projectId: string) {
  if (!isUuid(projectId)) throw new RequestError(404, "Projekt neexistuje.");
  return getDb().select({ id: requests.id, name: requests.name, status: requests.status, currentVersion: requests.currentVersion, updatedAt: requests.updatedAt, createdBy: requests.createdBy })
    .from(requests).where(and(eq(requests.workspaceId, workspaceId), eq(requests.projectId, projectId))).orderBy(asc(requests.status), desc(requests.updatedAt));
}
