-- ============================================================
-- NovaArc D1 Schema — Migration 0006: Project checkpoints
-- Auto-saved versioned file snapshots per AI turn.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS project_checkpoints (
  id            TEXT NOT NULL PRIMARY KEY,      -- "ck_{nanoid(16)}"
  project_id    TEXT NOT NULL,                  -- FK to projects(id); enforced in app layer
  label         TEXT NOT NULL DEFAULT '',       -- AI artifact title or user-facing label
  r2_key        TEXT NOT NULL,                  -- R2 object key for the file snapshot
  message_count INTEGER NOT NULL DEFAULT 0,     -- total messages at save time (for display)
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_checkpoints_project_created
  ON project_checkpoints(project_id, created_at DESC);
