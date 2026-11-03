import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getRecords,
  canDeleteSupplier,
  supplierProjects,
  validateSupplier,
} from "./records.ts";
import type { DemoState } from "./demo/store";
const initial: DemoState = {
  decisions: {},
  drafts: [],
  uploads: [],
  scenario: "normal",
  supplierEdits: {},
  removedSuppliers: [],
};
test("catalog uses fixture identities and protects related suppliers", () => {
  const records = getRecords(initial);
  for (const d of records.documents) {
    assert.ok(records.suppliers.some((s) => s.id === d.supplierId));
    assert.ok(records.projects.some((p) => p.id === d.projectId));
    assert.equal(canDeleteSupplier(d.supplierId, records), false);
  }
  assert.ok(supplierProjects("voltana", records).length);
  assert.equal(canDeleteSupplier("voltana", getRecords({ ...initial, scenario: "empty" })), false, "hidden demo fixtures still protect project history");
});
test("renaming a supplier keeps legacy uploads attached to its original identity", () => {
  const original = getRecords(initial).suppliers.find(
    (s) => s.id === "voltana",
  )!;
  const records = getRecords({
    ...initial,
    supplierEdits: { voltana: { ...original, name: "Nový název" }, replacement: { ...original, id: "replacement" } },
    uploads: [
      {
        id: "u",
        projectId: "nakup-listopad-2026",
        supplierName: original.name,
        filename: "a.pdf",
        format: "pdf",
        sizeBytes: 2,
        uploadedAt: "2026-11-02",
      },
    ],
  });
  assert.equal(
    records.documents.find((d) => d.id === "u")?.supplierId,
    "voltana",
  );
  assert.equal(
    records.documents.find((d) => d.id === "u")?.processingStatus,
    "uploaded",
  );
  assert.equal(
    records.suppliers.find((s) => s.id === "voltana")?.name,
    "Nový název",
  );
});
test("legacy supplier names share one stable identity; unused records can be deleted", () => {
  const supplier = {
    ...getRecords(initial).suppliers[0],
    id: "new",
    name: "New",
  };
  const records = getRecords({
    ...initial,
    supplierEdits: { new: supplier },
    uploads: ["a", "b"].map((id) => ({
      id,
      projectId: "p",
      supplierName: "Nová Firma",
      filename: id,
      format: "csv",
      sizeBytes: 1,
      uploadedAt: "2026-11-02",
    })),
  });
  assert.equal(
    new Set(
      records.documents
        .filter((d) => ["a", "b"].includes(d.id))
        .map((d) => d.supplierId),
    ).size,
    1,
  );
  assert.equal(canDeleteSupplier("new", records), true);
});
test("supplier validation rejects duplicates and unsafe websites", () => {
  const records = getRecords(initial);
  const s = records.suppliers[0];
  assert.ok(validateSupplier({ ...s, id: "new" }, records.suppliers).name);
  assert.ok(
    validateSupplier(
      { ...s, website: "javascript:alert(1)" },
      records.suppliers,
    ).website,
  );
  assert.ok(
    validateSupplier({ ...s, email: "invalid" }, records.suppliers).email,
  );
  assert.deepEqual(
    validateSupplier(
      { ...s, email: "a@b.cz", website: "https://example.com" },
      records.suppliers,
    ),
    {},
  );
});
