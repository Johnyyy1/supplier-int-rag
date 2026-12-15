-- Drops Copilot conversations and messages (M4). Back up first: conversations are user content.
-- Nothing else references these tables; procurement, documents and reviews are untouched.
DROP TABLE IF EXISTS copilot_messages;
DROP TABLE IF EXISTS copilot_conversations;
