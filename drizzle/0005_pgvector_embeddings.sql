-- Semantic retrieval needs pgvector >= 0.5 on the server. Fail loudly instead of
-- silently degrading: a missing extension is an infrastructure error (docs/database.md).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    RAISE EXCEPTION 'pgvector (extension "vector") is not installed on this PostgreSQL server; see docs/database.md';
  END IF;
END $$;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "product_embeddings" (
	"supplier_product_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"model_key" text NOT NULL,
	"dimensions" integer NOT NULL,
	"input_hash" text NOT NULL,
	"embedding" vector NOT NULL,
	"embedded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_embeddings_supplier_product_id_model_key_pk" PRIMARY KEY("supplier_product_id","model_key"),
	CONSTRAINT "product_embeddings_dims" CHECK (vector_dims("product_embeddings"."embedding") = "product_embeddings"."dimensions")
);
--> statement-breakpoint
ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_supplier_product_id_supplier_products_id_fk" FOREIGN KEY ("supplier_product_id") REFERENCES "public"."supplier_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_embeddings_model_idx" ON "product_embeddings" USING btree ("workspace_id","model_key");