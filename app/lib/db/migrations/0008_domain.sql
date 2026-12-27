-- ============================================================
-- NovaArc D1 Schema — Migration 0008: Custom domains
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

-- Add custom_domain column to projects
ALTER TABLE projects ADD COLUMN custom_domain TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_custom_domain
  ON projects(custom_domain) WHERE custom_domain IS NOT NULL;

-- Domain verification records
CREATE TABLE IF NOT EXISTS domain_verifications (
  id            TEXT NOT NULL PRIMARY KEY,  -- "dv_{nanoid(16)}"
  project_id    TEXT NOT NULL,
  domain        TEXT NOT NULL,
  -- status: 'pending' | 'verified' | 'failed'
  status        TEXT NOT NULL DEFAULT 'pending',
  txt_token     TEXT NOT NULL,              -- random token for TXT record verification
  verified_at   TEXT,
  last_checked  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_dv_domain ON domain_verifications(domain);
CREATE INDEX IF NOT EXISTS idx_dv_project ON domain_verifications(project_id);
