-- 0022_asset_slots_metrics.sql
-- Plan-before-generate / precision-asset architecture.
--
-- DIAGNOSIS (asset waste): the planner caps assets per build, but (a) the asset
-- manifest only SUGGESTS usage, so the LLM ignores most assets; (b) there is no
-- post-build verification of which assets actually appear in the output; (c) no
-- per-asset slot mapping. This migration adds:
--   * slot_id        — maps each generated asset to a named layout section.
--   * usage_status   — set after a build is saved: 'used' | 'unused' | 'injected'
--                      (NULL = not yet verified). Kept SEPARATE from save_status
--                      (the generation lifecycle) to avoid a destructive rebuild
--                      of the save_status CHECK constraint.
--   * build_metrics  — per-build efficiency log (planned vs used vs injected).

ALTER TABLE project_assets ADD COLUMN slot_id TEXT;
ALTER TABLE project_assets ADD COLUMN usage_status TEXT;

CREATE INDEX IF NOT EXISTS idx_project_assets_slot
  ON project_assets(project_id, slot_id)
  WHERE slot_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS build_metrics (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  assets_planned    INTEGER NOT NULL DEFAULT 0,
  assets_used       INTEGER NOT NULL DEFAULT 0,
  assets_injected   INTEGER NOT NULL DEFAULT 0,
  assets_unused     INTEGER NOT NULL DEFAULT 0,
  usage_rate        INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_build_metrics_project
  ON build_metrics(project_id, created_at DESC);
