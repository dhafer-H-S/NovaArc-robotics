-- Environment variables per project (P7)
CREATE TABLE IF NOT EXISTS project_env_vars (
  id          TEXT NOT NULL PRIMARY KEY,   -- "ev_{nanoid(16)}"
  project_id  TEXT NOT NULL,
  key         TEXT NOT NULL,
  value       TEXT NOT NULL DEFAULT '',    -- stored as plain-text (Workers KV secret not required for MVP)
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, key)
);
CREATE INDEX IF NOT EXISTS idx_env_vars_project
  ON project_env_vars(project_id);

-- Static-site deploys per project (P2)
CREATE TABLE IF NOT EXISTS project_deploys (
  id          TEXT NOT NULL PRIMARY KEY,   -- "dep_{nanoid(16)}"
  project_id  TEXT NOT NULL,
  site_url    TEXT NOT NULL,               -- e.g. https://novaarc.dev/site/{id}/
  r2_prefix   TEXT NOT NULL,               -- R2 key prefix for the built files
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deploys_project_created
  ON project_deploys(project_id, created_at DESC);
