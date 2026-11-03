-- Reverts 0000_ingestion_pipeline. Destroys all uploaded-document data in the
-- database (originals in object storage are not touched). Demo fixtures live in
-- code and are unaffected.
-- Run: psql "$DATABASE_URL" -f drizzle/rollback/0000_ingestion_pipeline.down.sql
BEGIN;
DROP TABLE IF EXISTS extracted_line_items;
DROP TABLE IF EXISTS extracted_offers;
DROP TABLE IF EXISTS extraction_runs;
DROP TABLE IF EXISTS processing_jobs;
DROP TABLE IF EXISTS document_versions;
DROP TABLE IF EXISTS documents;
DROP TABLE IF EXISTS suppliers;
DROP TABLE IF EXISTS projects;
DROP TABLE IF EXISTS workspaces;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1793732340770;
COMMIT;
