-- Destructive: removes canonical products, supplier products, candidates and the
-- identity decision audit. Export match_decisions before running this.
DROP TABLE IF EXISTS product_embeddings;
DROP TABLE IF EXISTS match_decisions;
DROP TABLE IF EXISTS match_candidates;
DROP TABLE IF EXISTS supplier_products;
DROP TABLE IF EXISTS products;
DROP INDEX IF EXISTS matching_runs_claim_idx;
ALTER TABLE matching_runs DROP COLUMN IF EXISTS run_after, DROP COLUMN IF EXISTS locked_at, DROP COLUMN IF EXISTS locked_by, DROP COLUMN IF EXISTS last_error, DROP COLUMN IF EXISTS cursor;
