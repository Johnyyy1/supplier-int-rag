import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Original files. Keys are generated from ids only, never from user input, so
 * a filename cannot escape the storage root. Files are written owner-only and
 * served exclusively through the authenticated download route.
 */
export interface ObjectStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
}

const SAFE_KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;

export function localStorage(root: string): ObjectStorage {
  const resolve = (key: string) => {
    if (!SAFE_KEY.test(key)) throw new Error("Invalid storage key");
    return path.join(path.resolve(root), key);
  };
  return {
    async put(key, bytes) {
      const file = resolve(key);
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    },
    async get(key) {
      return new Uint8Array(await readFile(resolve(key)));
    },
    async delete(key) {
      await rm(resolve(key), { force: true });
    },
  };
}

/** The bucket must deny public access; originals are served through our authorized API. */
export function s3Storage(client: S3Client, bucket: string): ObjectStorage {
  if (!bucket) throw new Error("S3_BUCKET is required");
  const input = (key: string) => {
    if (!SAFE_KEY.test(key)) throw new Error("Invalid storage key");
    return { Bucket: bucket, Key: key };
  };
  return {
    async put(key, bytes) {
      await client.send(new PutObjectCommand({ ...input(key), Body: bytes, IfNoneMatch: "*" }));
    },
    async get(key) {
      const response = await client.send(new GetObjectCommand(input(key)));
      if (!response.Body) throw new Error("Empty storage response");
      return response.Body.transformToByteArray();
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand(input(key)));
    },
  };
}

export function storageFromEnv(env = process.env): ObjectStorage {
  if (env.STORAGE_DRIVER === "s3") return s3Storage(new S3Client({
    region: env.AWS_REGION ?? "us-east-1",
    endpoint: env.S3_ENDPOINT || undefined,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
  }), env.S3_BUCKET ?? "");
  if ((env.STORAGE_DRIVER ?? "local") !== "local") throw new Error("Unsupported STORAGE_DRIVER");
  return localStorage(env.STORAGE_DIR ?? ".data/uploads");
}

export const storageKey = (workspaceId: string, documentId: string, versionId: string) =>
  `${workspaceId}/${documentId}/${versionId}`;
