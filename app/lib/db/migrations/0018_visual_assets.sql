-- ============================================================
-- NovaArc D1 Schema — Migration 0018: Visual asset system
-- Adds persistent media tables for uploads, AI generation, stock assets,
-- usage accounting, async video jobs, and build validation logs.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS project_assets (
  id                       TEXT PRIMARY KEY,
  project_id               TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source                   TEXT NOT NULL CHECK (source IN ('user_upload', 'ai_generated', 'pexels')),
  asset_type               TEXT NOT NULL CHECK (asset_type IN ('image', 'video', '3d', 'document', 'other')),
  purpose                  TEXT,
  assigned_role            TEXT,
  assigned_instruction     TEXT,
  filename                 TEXT NOT NULL,
  original_name            TEXT,
  file_extension           TEXT,
  file_size_bytes          INTEGER,
  mime_type                TEXT,
  url                      TEXT NOT NULL,
  thumbnail_url            TEXT,
  storage_key              TEXT NOT NULL,
  thumbnail_key            TEXT,
  prompt_used              TEXT,
  model_used               TEXT,
  pexels_id                TEXT,
  pexels_photographer      TEXT,
  pexels_photographer_url  TEXT,
  pexels_page_url          TEXT,
  width                    INTEGER,
  height                   INTEGER,
  duration_seconds         REAL,
  save_status              TEXT NOT NULL DEFAULT 'saved' CHECK (save_status IN ('saved', 'save_failed', 'pending')),
  is_deleted               INTEGER NOT NULL DEFAULT 0,
  created_at               TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at               TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_project_assets_project_id
  ON project_assets(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_assets_user_id
  ON project_assets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_assets_source
  ON project_assets(source);
CREATE INDEX IF NOT EXISTS idx_project_assets_assigned_role
  ON project_assets(project_id, assigned_role)
  WHERE assigned_role IS NOT NULL AND is_deleted = 0;

CREATE TABLE IF NOT EXISTS asset_usage (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_type    TEXT,
  source        TEXT,
  model_used    TEXT,
  cost_tokens   INTEGER NOT NULL DEFAULT 0,
  cost_credits  REAL NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_asset_usage_user_created
  ON asset_usage(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_usage_project_created
  ON asset_usage(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS asset_generation_jobs (
  id             TEXT PRIMARY KEY,
  asset_id       TEXT NOT NULL REFERENCES project_assets(id) ON DELETE CASCADE,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider       TEXT NOT NULL,
  job_id         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  last_error     TEXT,
  attempts       INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_asset_jobs_project_status
  ON asset_generation_jobs(project_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_jobs_job_id
  ON asset_generation_jobs(job_id);

CREATE TABLE IF NOT EXISTS build_validation_logs (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  deploy_id        TEXT,
  errors_found     INTEGER NOT NULL DEFAULT 0,
  errors_fixed     INTEGER NOT NULL DEFAULT 0,
  errors_remaining INTEGER NOT NULL DEFAULT 0,
  details_json     TEXT NOT NULL DEFAULT '{}',
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_build_validation_project_created
  ON build_validation_logs(project_id, created_at DESC);
