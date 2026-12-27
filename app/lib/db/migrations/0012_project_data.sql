-- ============================================================
-- PROJECT DATA — key-value store for user project data
-- Provides an internal REST backend for AI-generated apps that
-- don't need (or haven't connected) Supabase yet.
-- ============================================================
CREATE TABLE IF NOT EXISTS project_data (
  id          TEXT NOT NULL PRIMARY KEY,        -- "pd_{nanoid(16)}"
  project_id  TEXT NOT NULL,
  collection  TEXT NOT NULL,                    -- logical table name, e.g. "notes"
  record      TEXT NOT NULL DEFAULT '{}',       -- arbitrary JSON blob
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_project_data_coll
  ON project_data(project_id, collection, created_at DESC);
