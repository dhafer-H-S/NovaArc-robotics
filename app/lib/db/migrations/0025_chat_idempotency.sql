-- ============================================================
-- NovaArc D1 Schema — Migration 0025: Chat idempotency keys
-- Prevent duplicate /api/chat processing when client retries aborted requests.
-- ============================================================

CREATE TABLE IF NOT EXISTS chat_idempotency (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL,
  project_id          TEXT,
  client_message_id   TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, client_message_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_idempotency_lookup
ON chat_idempotency(user_id, client_message_id, created_at DESC);
