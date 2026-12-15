-- Drops commercial term proposals and reviews, document chunks and chunk embeddings (M2.2),
-- and the documents soft-delete column. Back up first: term reviews are user decisions and
-- soft-deleted documents become visible again. Chunks and embeddings are derived and can be rebuilt.
DROP TABLE IF EXISTS document_chunk_embeddings;
DROP TABLE IF EXISTS document_chunks;
DROP TABLE IF EXISTS commercial_term_events;
DROP TABLE IF EXISTS commercial_terms;
ALTER TABLE documents DROP COLUMN IF EXISTS deleted_at;
