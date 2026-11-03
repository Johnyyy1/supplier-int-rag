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
