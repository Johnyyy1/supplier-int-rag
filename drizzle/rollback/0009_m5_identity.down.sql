-- Removes M5.1 identity: users, sessions, password hashes, memberships, invitations,
-- rate-limit counters and Copilot turn leases. Back up first: accounts cannot be
-- recovered. Tenant data (projects, documents, reviews, comparisons) is untouched.
DROP TABLE IF EXISTS copilot_turn_leases;
DROP INDEX IF EXISTS copilot_messages_request_key_uq;
ALTER TABLE copilot_messages DROP COLUMN IF EXISTS request_key;
DROP TABLE IF EXISTS workspace_invitations;
DROP TABLE IF EXISTS workspace_members;
DROP TABLE IF EXISTS auth_rate_limits;
DROP TABLE IF EXISTS auth_verifications;
DROP TABLE IF EXISTS auth_accounts;
DROP TABLE IF EXISTS auth_sessions;
DROP TABLE IF EXISTS auth_users;
ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_slug_unique;
ALTER TABLE workspaces DROP COLUMN IF EXISTS slug, DROP COLUMN IF EXISTS logo, DROP COLUMN IF EXISTS metadata;
