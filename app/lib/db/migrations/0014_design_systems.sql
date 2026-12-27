-- Migration 0014: Design systems table + projects.design_system_id column
-- Stores curated brand design systems (seeded from open-design, Apache-2.0).
-- content_agent is a compact ~600-token summary injected per chat message.
-- content_full stores the full DESIGN.md for future reference.

CREATE TABLE IF NOT EXISTS design_systems (
  id             TEXT PRIMARY KEY,
  slug           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT 'brand',    -- 'brand' | 'minimal' | 'material' | 'custom'
  thumbnail_color TEXT NOT NULL DEFAULT '#6b7280', -- hex color for picker card
  content_agent  TEXT NOT NULL DEFAULT '',         -- compressed ~600-token prompt guide
  content_full   TEXT NOT NULL DEFAULT '',         -- full DESIGN.md (optional, for reference)
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Add design system reference to projects
ALTER TABLE projects ADD COLUMN design_system_id TEXT REFERENCES design_systems(id);
