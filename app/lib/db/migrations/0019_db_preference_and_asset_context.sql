-- ============================================================
-- NovaArc D1 Schema — Migration 0019: DB preference persistence
-- and smart visual asset context metadata.
-- ============================================================

-- ------------------------------
-- User-level DB preference model
-- ------------------------------
ALTER TABLE users ADD COLUMN default_db_provider TEXT CHECK (default_db_provider IN ('novarc', 'supabase'));
ALTER TABLE users ADD COLUMN supabase_url_encrypted TEXT;
ALTER TABLE users ADD COLUMN supabase_anon_key_encrypted TEXT;
ALTER TABLE users ADD COLUMN db_preference_confirmed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN db_preference_set_at TEXT;

CREATE INDEX IF NOT EXISTS idx_users_default_db_provider
  ON users(default_db_provider);

-- --------------------------------
-- Project-level DB provider override
-- --------------------------------
ALTER TABLE projects ADD COLUMN db_provider TEXT NOT NULL DEFAULT 'inherit' CHECK (db_provider IN ('inherit', 'novarc', 'supabase'));
ALTER TABLE projects ADD COLUMN supabase_url_override_encrypted TEXT;
ALTER TABLE projects ADD COLUMN supabase_anon_key_override_encrypted TEXT;

CREATE INDEX IF NOT EXISTS idx_projects_db_provider
  ON projects(db_provider);

-- ------------------------------
-- Rich asset analysis persistence
-- ------------------------------
ALTER TABLE project_assets ADD COLUMN ai_analysis TEXT;
ALTER TABLE project_assets ADD COLUMN ai_analysis_updated_at TEXT;

CREATE TABLE IF NOT EXISTS project_brand (
  project_id                TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  primary_color             TEXT,
  secondary_color           TEXT,
  accent_color              TEXT,
  background_color          TEXT,
  extracted_from_asset_id   TEXT REFERENCES project_assets(id) ON DELETE SET NULL,
  set_at                    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at                TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS project_asset_relationships (
  project_id                TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  visual_coherence          TEXT,
  dominant_style            TEXT,
  recommended_layout        TEXT,
  color_palette_json        TEXT NOT NULL DEFAULT '[]',
  asset_relationships_json  TEXT NOT NULL DEFAULT '[]',
  missing_assets_json       TEXT NOT NULL DEFAULT '[]',
  updated_at                TEXT NOT NULL DEFAULT (datetime('now'))
);
