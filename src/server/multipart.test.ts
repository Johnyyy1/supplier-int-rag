import assert from "node:assert/strict";
import { test } from "node:test";
import { readUploadForm } from "./multipart.ts";

test("upload stream is bounded even without Content-Length", async () => {
  const form = new FormData();
  form.set("file", new Blob(["hello"]), "catalog.csv");
  assert.equal((await readUploadForm(new Request("http://localhost", { method: "POST", body: form }))).get("file") instanceof File, true);
  await assert.rejects(readUploadForm(new Request("http://localhost", { method: "POST", body: new Uint8Array(11) }), 10), { status: 413 });
});
