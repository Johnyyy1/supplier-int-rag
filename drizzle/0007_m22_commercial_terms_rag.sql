CREATE TABLE "commercial_term_events" (
	"sequence" bigserial NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_version_id" uuid NOT NULL,
	"term_key" text NOT NULL,
	"basis" text NOT NULL,
	"action" text NOT NULL,
	"value" jsonb,
	"note" text DEFAULT '' NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commercial_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_version_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"key" text NOT NULL,
	"type" text NOT NULL,
	"basis" text NOT NULL,
	"proposal" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_chunk_embeddings" (
	"workspace_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"model_key" text NOT NULL,
	"dimensions" integer NOT NULL,
	"embedding" vector NOT NULL,
	"embedded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_chunk_embeddings_workspace_id_model_key_content_hash_pk" PRIMARY KEY("workspace_id","model_key","content_hash"),
	CONSTRAINT "document_chunk_embeddings_dims" CHECK (vector_dims("document_chunk_embeddings"."embedding") = "document_chunk_embeddings"."dimensions")
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"document_version_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"chunk_key" text NOT NULL,
	"ordinal" integer NOT NULL,
	"kind" text NOT NULL,
	"section" text NOT NULL,
	"heading" text,
	"text" text NOT NULL,
	"normalized" text NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "normalized")) STORED,
	"identifiers" text[] NOT NULL,
	"term_types" text[] NOT NULL,
	"refs" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"chunker_version" text NOT NULL,
	"representation_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commercial_term_events" ADD CONSTRAINT "commercial_term_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_term_events" ADD CONSTRAINT "commercial_term_events_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_terms" ADD CONSTRAINT "commercial_terms_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_terms" ADD CONSTRAINT "commercial_terms_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_terms" ADD CONSTRAINT "commercial_terms_run_id_extraction_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."extraction_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunk_embeddings" ADD CONSTRAINT "document_chunk_embeddings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_run_id_extraction_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."extraction_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commercial_term_events_version_idx" ON "commercial_term_events" USING btree ("workspace_id","document_version_id","term_key");--> statement-breakpoint
CREATE UNIQUE INDEX "commercial_terms_run_key_uq" ON "commercial_terms" USING btree ("run_id","key");--> statement-breakpoint
CREATE INDEX "commercial_terms_version_idx" ON "commercial_terms" USING btree ("workspace_id","document_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_chunks_run_key_uq" ON "document_chunks" USING btree ("run_id","chunk_key");--> statement-breakpoint
CREATE INDEX "document_chunks_version_idx" ON "document_chunks" USING btree ("workspace_id","document_version_id");--> statement-breakpoint
CREATE INDEX "document_chunks_hash_idx" ON "document_chunks" USING btree ("workspace_id","content_hash");--> statement-breakpoint
CREATE INDEX "document_chunks_search_idx" ON "document_chunks" USING gin ("search");--> statement-breakpoint
CREATE INDEX "document_chunks_identifiers_idx" ON "document_chunks" USING gin ("identifiers");