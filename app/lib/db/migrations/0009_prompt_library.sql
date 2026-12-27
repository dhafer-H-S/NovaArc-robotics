-- Migration 0009: prompt_library table + app_integrations token columns

CREATE TABLE IF NOT EXISTS prompt_library (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_prompt_library_user
  ON prompt_library(user_id, created_at DESC);

ALTER TABLE app_integrations ADD COLUMN access_token_encrypted TEXT;
ALTER TABLE app_integrations ADD COLUMN token_expires_at TEXT;
