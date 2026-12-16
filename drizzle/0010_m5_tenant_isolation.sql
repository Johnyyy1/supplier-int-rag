-- M5.1 database-enforced tenant isolation (docs/tenancy.md).
--
-- 1. si_app: the role the web app and workers use (through a LOGIN role that is a
--    member of it). NOBYPASSRLS, not the table owner, so row-level security applies.
--    The migration role owns the tables and is not restricted (no FORCE): it runs
--    migrations, backups and the narrow SECURITY DEFINER functions below.
-- 2. Every tenant table: RLS with one policy, workspace_id = app_workspace_id().
--    The app sets app.workspace_id with set_config(..., true) inside each
--    transaction (src/server/db/client.ts), so a pooled connection never keeps it.
--    Unset context means no rows and failed inserts: fail closed.
-- 3. Composite foreign keys (workspace_id, x_id) → parent(workspace_id, id):
--    a row can never reference another workspace's row, even by a known id.
--    Foreign key checks bypass RLS, so this is not implied by 2.
-- 4. Audit tables are insert-only for si_app.
-- 5. Workers claim jobs across workspaces only through functions that return ids.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'si_app') THEN
    CREATE ROLE si_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION app_workspace_id() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'projects', 'suppliers', 'documents', 'document_versions', 'processing_jobs', 'extraction_runs',
    'extracted_offers', 'extracted_line_items', 'review_events', 'matching_runs', 'matching_events',
    'products', 'supplier_products', 'match_candidates', 'match_decisions', 'product_embeddings',
    'procurement_requests', 'procurement_request_versions', 'offer_terms', 'procurement_comparisons',
    'commercial_terms', 'commercial_term_events', 'document_chunks', 'document_chunk_embeddings',
    'copilot_conversations', 'copilot_messages', 'copilot_turn_leases'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO si_app USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Composite tenant keys for every single-column foreign key between two tenant tables.
DO $$
DECLARE fk record;
BEGIN
  FOR fk IN
    SELECT c.conrelid::regclass::text AS child, a.attname AS col, c.confrelid::regclass::text AS parent
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
      AND c.confrelid <> 'workspaces'::regclass
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'workspace_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'workspace_id' AND NOT x.attisdropped)
      AND c.conrelid NOT IN ('workspace_members'::regclass, 'workspace_invitations'::regclass)
    ORDER BY 1, 2
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I (workspace_id, id)', fk.parent || '_tenant_key', fk.parent);
    -- Fails the migration if existing rows already cross workspaces: that must be investigated, not hidden.
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (workspace_id, %I) REFERENCES %I (workspace_id, id)',
      fk.child, fk.child || '_' || fk.col || '_tfk', fk.col, fk.parent);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO si_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO si_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO si_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON review_events, commercial_term_events, matching_events, offer_terms, procurement_comparisons, procurement_request_versions FROM si_app;
--> statement-breakpoint
-- Workers: claim the next job of any workspace. Returns only ids; the job is then
-- processed inside that workspace's context.
CREATE FUNCTION app_claim_processing_job(p_worker text) RETURNS TABLE (id uuid, workspace_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE processing_jobs SET status = 'running', locked_at = now(), locked_by = p_worker, attempts = attempts + 1
  WHERE processing_jobs.id = (
    SELECT j.id FROM processing_jobs j
    WHERE j.status = 'queued' AND j.run_after <= now()
    ORDER BY j.run_after, j.created_at
    FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING processing_jobs.id, processing_jobs.workspace_id
$$;
--> statement-breakpoint
CREATE FUNCTION app_claim_matching_run(p_worker text) RETURNS TABLE (id uuid, workspace_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE matching_runs SET status = 'running', locked_at = now(), locked_by = p_worker, attempts = attempts + 1
  WHERE matching_runs.id = (
    SELECT r.id FROM matching_runs r
    WHERE r.status = 'queued' AND r.run_after <= now()
      AND NOT EXISTS (SELECT 1 FROM matching_runs x WHERE x.project_id = r.project_id AND x.status = 'running')
      AND NOT EXISTS (
        SELECT 1 FROM documents d JOIN document_versions v ON v.document_id = d.id
        WHERE d.project_id = r.project_id AND v.status IN ('uploaded', 'queued', 'parsing', 'extracting'))
    ORDER BY r.run_after, r.created_at
    FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING matching_runs.id, matching_runs.workspace_id
$$;
--> statement-breakpoint
-- Workers: running jobs and matching runs whose lock is older than the limit (crashed workers).
CREATE FUNCTION app_stale_work(p_kind text, p_stale_seconds integer) RETURNS TABLE (id uuid, workspace_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT j.id, j.workspace_id FROM processing_jobs j
  WHERE p_kind = 'processing' AND j.status = 'running' AND j.locked_at < now() - make_interval(secs => p_stale_seconds)
  UNION ALL
  SELECT r.id, r.workspace_id FROM matching_runs r
  WHERE p_kind = 'matching' AND r.status = 'running' AND r.locked_at < now() - make_interval(secs => p_stale_seconds)
$$;
--> statement-breakpoint
-- Operations: queue health without any tenant data (counts and ages only).
CREATE FUNCTION app_queue_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'processing', (SELECT jsonb_build_object(
      'queued', count(*) FILTER (WHERE status = 'queued'),
      'running', count(*) FILTER (WHERE status = 'running'),
      'failedLast24h', count(*) FILTER (WHERE status = 'failed' AND finished_at > now() - interval '24 hours'),
      'oldestQueuedSeconds', coalesce(extract(epoch FROM now() - min(created_at) FILTER (WHERE status = 'queued'))::int, 0))
      FROM processing_jobs),
    'matching', (SELECT jsonb_build_object(
      'queued', count(*) FILTER (WHERE status = 'queued'),
      'running', count(*) FILTER (WHERE status = 'running'),
      'failedLast24h', count(*) FILTER (WHERE status = 'failed' AND finished_at > now() - interval '24 hours'),
      'oldestQueuedSeconds', coalesce(extract(epoch FROM now() - min(created_at) FILTER (WHERE status = 'queued'))::int, 0))
      FROM matching_runs))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_claim_processing_job(text), app_claim_matching_run(text), app_stale_work(text, integer), app_queue_stats() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_claim_processing_job(text), app_claim_matching_run(text), app_stale_work(text, integer), app_queue_stats() TO si_app;
--> statement-breakpoint
-- Tables created by later migrations get the same grants; each still needs its own policy.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO si_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO si_app;
