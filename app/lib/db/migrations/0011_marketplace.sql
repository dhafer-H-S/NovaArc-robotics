-- Migration 0011: marketplace_listings table
-- Stores user-submitted apps/tools for the NovaArc marketplace.

CREATE TABLE IF NOT EXISTS marketplace_listings (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  category      TEXT NOT NULL DEFAULT 'app',
  tags          TEXT NOT NULL DEFAULT '',
  icon_url      TEXT,
  demo_url      TEXT,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK(status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  reject_reason TEXT,
  approved_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_marketplace_user   ON marketplace_listings(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_status ON marketplace_listings(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_project ON marketplace_listings(project_id);
