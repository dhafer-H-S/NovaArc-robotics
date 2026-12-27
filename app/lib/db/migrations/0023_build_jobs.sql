-- ============================================================
-- NovaArc D1 Schema — Migration 0023: Build job tracking
-- Persistent status tracking for chat/build startup resilience.
-- ============================================================

CREATE TABLE IF NOT EXISTS build_jobs (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  prompt        TEXT NOT NULL,
  build_mode    TEXT NOT NULL DEFAULT 'auto',
  status        TEXT NOT NULL DEFAULT 'queued',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 3,
  error_message TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  started_at    TEXT,
  completed_at  TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_build_jobs_project ON build_jobs(project_id);
CREATE INDEX IF NOT EXISTS idx_build_jobs_status ON build_jobs(status);
CREATE INDEX IF NOT EXISTS idx_build_jobs_user ON build_jobs(user_id);

CREATE TABLE IF NOT EXISTS build_error_log (
  id               TEXT PRIMARY KEY,
  project_id       TEXT,
  user_id          TEXT,
  request_id       TEXT,
  error_message    TEXT,
  completed_steps  TEXT,
  user_message     TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_build_error_log_project ON build_error_log(project_id, created_at DESC);
