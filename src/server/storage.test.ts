import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { S3Client } from "@aws-sdk/client-s3";
import { s3Storage } from "./storage.ts";

test("S3 storage sends signed private object requests and preserves bytes", async () => {
  let saved = Buffer.alloc(0);
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    assert.match(req.headers.authorization ?? "", /^AWS4-HMAC-SHA256 /);
    assert.equal(req.headers["x-amz-acl"], undefined);
    calls.push(req.method!);
    if (req.method === "PUT") {
      assert.equal(req.headers["if-none-match"], "*");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      saved = Buffer.concat(chunks);
    }
    res.end(req.method === "GET" ? saved : undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const client = new S3Client({ region: "us-east-1", endpoint: `http://127.0.0.1:${port}`, forcePathStyle: true,
    credentials: { accessKeyId: "test", secretAccessKey: "test" } });
  try {
    const storage = s3Storage(client, "test-bucket");
    const bytes = new Uint8Array([1, 2, 3]);
    await storage.put("workspace/document/version", bytes);
    assert.deepEqual(await storage.get("workspace/document/version"), bytes);
    await storage.delete("workspace/document/version");
    await assert.rejects(storage.get("../escape"));
    assert.deepEqual(calls, ["PUT", "GET", "DELETE"]);
  } finally {
    client.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("storage migration copies verified originals once and never touches the source", async () => {
  const { mkdtemp, rm, readdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { createHash } = await import("node:crypto");
  const { localStorage } = await import("./storage.ts");
  const { migrateOriginals } = await import("./storage-migrate.ts");
  const dir = await mkdtemp(path.join(tmpdir(), "si-migrate-"));
  try {
    const source = localStorage(path.join(dir, "from"));
    const target = localStorage(path.join(dir, "to"));
    const bytes = new TextEncoder().encode("kód;cena\nA;1\n");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await source.put("w/d/v1", bytes);
    await source.put("w/d/v2", new TextEncoder().encode("changed after upload"));
    const rows = [{ storageKey: "w/d/v1", sha256 }, { storageKey: "w/d/v2", sha256 }, { storageKey: "w/d/gone", sha256 }];

    const dry = await migrateOriginals(rows, source, target, false);
    assert.deepEqual(dry, { total: 3, wouldCopy: 1, copied: 0, alreadyPresent: 0, missing: ["w/d/gone"], checksumMismatch: ["w/d/v2"], conflict: [] });
    await assert.rejects(readdir(path.join(dir, "to")), { code: "ENOENT" }, "a dry run writes nothing");

    assert.equal((await migrateOriginals(rows, source, target, true)).copied, 1);
    assert.deepEqual(await target.get("w/d/v1"), bytes);
    const again = await migrateOriginals(rows, source, target, true);
    assert.deepEqual([again.copied, again.alreadyPresent], [0, 1], "re-running is safe");
    assert.deepEqual(await source.get("w/d/v1"), bytes, "source unchanged");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
