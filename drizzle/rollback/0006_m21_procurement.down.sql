-- Drops procurement requests, offer terms and stored comparisons (M2.1). Back up first:
-- these are user decisions and audit records, not derived data.
DROP TABLE IF EXISTS procurement_comparisons;
DROP TABLE IF EXISTS procurement_request_versions;
DROP TABLE IF EXISTS procurement_requests;
DROP TABLE IF EXISTS offer_terms;
