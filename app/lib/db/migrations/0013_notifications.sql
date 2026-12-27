-- Migration 0013: In-app notification system
-- Stores per-user notifications (project invites, etc.)

CREATE TABLE IF NOT EXISTS notifications (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  type        TEXT NOT NULL,          -- 'project_invite' | future types
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  data_json   TEXT,                   -- JSON payload, e.g. {project_id, invite_id, role}
  read        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications(user_id, read, created_at);
