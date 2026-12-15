import { writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { sql } from "drizzle-orm";
import type { Embedder } from "../../src/server/ai/embeddings.ts";
import { getDb, closeDb, schema } from "../../src/server/db/client.ts";
import { assertDisposable } from "../../src/server/db/disposable.ts";
import { searchChunks, type RetrievalReader } from "../../src/server/retrieval/documents.ts";

const url = process.env.EVAL_DATABASE_URL;
if (!url || new URL(url).pathname !== "/si_eval") throw Error("EVAL_DATABASE_URL must point to si_eval");
await assertDisposable(url);
process.env.DATABASE_URL = url;
const db = getDb();
const sizes = (process.env.SI_SCALE_DOCUMENTS ?? "100,1000,2500").split(",").map(Number);
if (sizes.some((size) => !Number.isSafeInteger(size) || size < 10 || size > 10000)) throw Error("Invalid corpus sizes");
const chunksPerDocument = 20;
const dimensions = 1024;
const embedder = {
  key: "synthetic:scale:1024:v1", dimensions,
  async embed(texts: string[]) {
    return texts.map(() => Array.from({ length: dimensions }, (_, n) => (n % 97 + 1) / 97));
  },
} as Embedder;
const timing = (ms: number[]) => {
  const values = ms.sort((a, b) => a - b);
  return { p50: values[Math.ceil(values.length * .5) - 1], p95: values[Math.ceil(values.length * .95) - 1] };
};

try {
  const results = [];
  for (const documents of sizes) {
    await db.execute(sql`truncate workspaces cascade`);
    const [workspace] = await db.insert(schema.workspaces).values({ name: "Synthetic scale" }).returning();
    const [project, other] = await db.insert(schema.projects).values([
      { workspaceId: workspace.id, name: "Primary", baseCurrency: "CZK" },
      { workspaceId: workspace.id, name: "Secondary", baseCurrency: "CZK" },
    ]).returning();
    const [supplier] = await db.insert(schema.suppliers).values({ workspaceId: workspace.id, name: "Synthetic", normalizedName: "synthetic" }).returning();
    const start = performance.now();
    await db.execute(sql`insert into documents (workspace_id,project_id,supplier_id,filename,format)
      select ${workspace.id},case when i%10=0 then ${project.id}::uuid else ${other.id}::uuid end,${supplier.id},i||'.csv','csv'
      from generate_series(1,${documents}::int) i`);
    await db.execute(sql`insert into document_versions (workspace_id,document_id,version,storage_key,size_bytes,sha256,content_type,status)
      select workspace_id,id,1,id::text,0,id::text,'text/csv','completed' from documents where workspace_id=${workspace.id}`);
    await db.execute(sql`insert into processing_jobs (workspace_id,document_version_id,status)
      select workspace_id,id,'succeeded' from document_versions where workspace_id=${workspace.id}`);
    await db.execute(sql`insert into extraction_runs (workspace_id,document_version_id,job_id,status,parser,parser_version,started_at)
      select workspace_id,document_version_id,id,'completed','scale','1',now() from processing_jobs where workspace_id=${workspace.id}`);
    await db.execute(sql`update document_versions v set current_run_id=r.id from extraction_runs r
      where v.id=r.document_version_id and v.workspace_id=r.workspace_id and v.workspace_id=${workspace.id}`);
    await db.execute(sql`
      insert into document_chunks (workspace_id,project_id,supplier_id,document_id,document_version_id,run_id,chunk_key,ordinal,kind,section,text,normalized,identifiers,term_types,refs,content_hash,chunker_version,representation_version)
      select d.workspace_id,d.project_id,d.supplier_id,d.id,v.id,v.current_run_id,
        md5(body),seq,'text','Scale',body,lower(body),array[upper(code)],'{}','[]',md5(body),'scale','scale'
      from documents d join document_versions v on v.document_id=d.id and v.workspace_id=d.workspace_id
      cross join generate_series(1,${chunksPerDocument}::int) seq
      cross join lateral (select 'M'||split_part(d.filename,'.',1)||'X'||seq as code) codes
      cross join lateral (select code|| case when seq%5=0 then ' Doprava over shipment ' else ' Connector brass seal ' end||seq as body) bodies
      where d.workspace_id=${workspace.id}`);
    const lexicalIndexMs = performance.now() - start;
    const vectorStart = performance.now();
    await db.execute(sql`insert into document_chunk_embeddings(workspace_id,content_hash,model_key,dimensions,embedding)
      select workspace_id,content_hash,${embedder.key},${dimensions},(
        '['|| string_agg(((n+c.ordinal)%97+1)::text,',' order by n)||']')::vector
      from document_chunks c cross join generate_series(1,${dimensions}::int) n
      where c.workspace_id=${workspace.id} group by c.workspace_id,c.content_hash,c.ordinal`);
    const vectorIndexMs = performance.now() - vectorStart;
    await db.execute(sql`analyze`);
    const cases = [
      { name: "identifier", question: "part number M100X10", mode: "lexical" },
      { name: "lexical", question: "doprava", mode: "lexical" },
      { name: "scoped_lexical", question: "doprava", mode: "lexical", projectId: project.id },
      { name: "exact_vector", question: "doprava", mode: "semantic" },
      { name: "scoped_vector", question: "doprava", mode: "semantic", projectId: project.id },
    ] as const;
    const queries = [];
    for (const { name, ...config } of cases) {
      const q = { ...config, workspaceId: workspace.id, embedder };
      await searchChunks(db, q);
      const samples = [];
      for (let i = 0; i < 30; i++) {
        const began = performance.now();
        await searchChunks(db, q);
        samples.push(performance.now() - began);
      }
      const plans: unknown[] = [];
      const traced = {
        select: db.select.bind(db),
        execute: async (statement: Parameters<RetrievalReader["execute"]>[0]) => {
          plans.push(await db.execute(sql`explain (analyze,buffers,format json) ${statement}`));
          return db.execute(statement);
        },
      } as unknown as RetrievalReader;
      await searchChunks(traced, q);
      queries.push({ name, ...timing(samples), plans });
    }
    const [{ chunksBytes, vectorsBytes, lexicalIndexesBytes, vectorIndexesBytes }] = await db.execute<{
      chunksBytes: number; vectorsBytes: number; lexicalIndexesBytes: number; vectorIndexesBytes: number;
    }>(sql`select pg_total_relation_size('document_chunks')::int "chunksBytes",
      pg_total_relation_size('document_chunk_embeddings')::int "vectorsBytes",
      pg_indexes_size('document_chunks')::int "lexicalIndexesBytes",
      pg_indexes_size('document_chunk_embeddings')::int "vectorIndexesBytes"`);
    const reindexStart = performance.now();
    const [index] = await db.execute<{ indexdef: string }>(sql`select indexdef from pg_indexes where indexname='document_chunks_search_idx'`);
    await db.execute(sql`reindex index document_chunks_search_idx`);
    results.push({ documents, chunks: documents * chunksPerDocument, lexicalIndexMs, vectorIndexMs,
      reindexMs: performance.now() - reindexStart, indexDefinition: index.indexdef,
      chunksBytes, vectorsBytes, lexicalIndexesBytes, vectorIndexesBytes, rssBytes: process.memoryUsage.rss(), queries });
    console.log(JSON.stringify({ documents, chunks: documents * chunksPerDocument, lexicalIndexMs, vectorIndexMs,
      queries: queries.map(({ name, p50, p95 }) => ({ name, p50, p95 })) }));
  }
  const out = process.argv.indexOf("--out");
  if (out !== -1) writeFileSync(process.argv[out + 1], JSON.stringify({ cpu: cpus()[0]?.model, memoryBytes: totalmem(), dimensions, results }, null, 2) + "\n");
} finally {
  await closeDb();
}
