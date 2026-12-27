-- ============================================================
-- NovaArc D1 Schema — Migration 0038: Project links (cross-project memory)
--
-- Lets one project be built "on top of" another so NovaArc carries a project's
-- memory forward into a new build. Example: a user designs a robot (a robotics
-- project), then starts a mobile app to control it — the app project links back
-- to the robot so the assistant knows its platform, components, comms interfaces
-- and firmware, and can build a matching companion.
--
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS project_links (
  id                TEXT PRIMARY KEY,                    -- plink_*
  child_project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,  -- the new build
  parent_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,  -- the source it builds on
  relation          TEXT NOT NULL DEFAULT 'companion',  -- 'companion' | 'continuation' | 'fork'
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_project_links_child ON project_links(child_project_id);
CREATE INDEX IF NOT EXISTS idx_project_links_parent ON project_links(parent_project_id);
