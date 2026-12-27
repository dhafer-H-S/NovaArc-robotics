-- 0021_audio_assets.sql
-- Audio Intelligence System: allow asset_type='audio' and add audio metadata columns.
-- SQLite cannot ALTER an existing CHECK constraint, so project_assets is rebuilt
-- (data-preserving). D1 Time Travel can restore if needed.

PRAGMA foreign_keys=OFF;

CREATE TABLE project_assets_new (
  id                       TEXT PRIMARY KEY,
  project_id               TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source                   TEXT NOT NULL CHECK (source IN ('user_upload', 'ai_generated', 'pexels')),
  asset_type               TEXT NOT NULL CHECK (asset_type IN ('image', 'video', 'audio', '3d', 'document', 'other')),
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
  updated_at               TEXT NOT NULL DEFAULT (datetime('now')),
  ai_analysis              TEXT,
  ai_analysis_updated_at   TEXT,
  audio_duration_seconds   REAL,
  audio_format             TEXT,
  audio_is_instrumental    INTEGER,
  has_audio                INTEGER NOT NULL DEFAULT 0
);

INSERT INTO project_assets_new (
  id, project_id, user_id, source, asset_type, purpose, assigned_role, assigned_instruction,
  filename, original_name, file_extension, file_size_bytes, mime_type, url, thumbnail_url,
  storage_key, thumbnail_key, prompt_used, model_used, pexels_id, pexels_photographer,
  pexels_photographer_url, pexels_page_url, width, height, duration_seconds, save_status,
  is_deleted, created_at, updated_at, ai_analysis, ai_analysis_updated_at
)
SELECT
  id, project_id, user_id, source, asset_type, purpose, assigned_role, assigned_instruction,
  filename, original_name, file_extension, file_size_bytes, mime_type, url, thumbnail_url,
  storage_key, thumbnail_key, prompt_used, model_used, pexels_id, pexels_photographer,
  pexels_photographer_url, pexels_page_url, width, height, duration_seconds, save_status,
  is_deleted, created_at, updated_at, ai_analysis, ai_analysis_updated_at
FROM project_assets;

DROP TABLE project_assets;
ALTER TABLE project_assets_new RENAME TO project_assets;

CREATE INDEX IF NOT EXISTS idx_project_assets_project_id
  ON project_assets(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_assets_user_id
  ON project_assets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_assets_source
  ON project_assets(source);
CREATE INDEX IF NOT EXISTS idx_project_assets_assigned_role
  ON project_assets(project_id, assigned_role)
  WHERE assigned_role IS NOT NULL AND is_deleted = 0;

PRAGMA foreign_keys=ON;
