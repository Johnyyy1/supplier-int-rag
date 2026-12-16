-- Removes database-enforced tenant isolation (M5.1): policies, composite tenant keys,
-- worker functions and si_app grants. No data changes. The cluster-wide si_app role is
-- kept because other databases on the server may use it; drop it by hand if none does.
DROP FUNCTION IF EXISTS app_claim_processing_job(text), app_claim_matching_run(text), app_stale_work(text, integer), app_queue_stats();
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_isolation' LOOP
    EXECUTE format('DROP POLICY tenant_isolation ON %I', r.tablename);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
  FOR r IN SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint
           WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND conname LIKE '%\_tfk' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
  FOR r IN SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE '%\_tenant\_key' LOOP
    EXECUTE format('DROP INDEX %I', r.indexname);
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS app_workspace_id();
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM si_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM si_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM si_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM si_app;
REVOKE USAGE ON SCHEMA public FROM si_app;
