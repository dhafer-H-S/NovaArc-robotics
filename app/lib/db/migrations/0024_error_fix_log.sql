CREATE TABLE IF NOT EXISTS error_fix_log (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL,
  errors_found  INTEGER NOT NULL DEFAULT 0,
  errors_fixed  INTEGER NOT NULL DEFAULT 0,
  fix_summary   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_error_fix_log_project ON error_fix_log(project_id, created_at DESC);
